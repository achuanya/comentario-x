package svc

import (
	"container/list"
	"database/sql"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/LumenResearch/uasurfer"
	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// PageService is a service interface for dealing with pages
type PageService interface {
	// CommentCounts returns a map of comment counts by page path, for the specified host and multiple paths
	CommentCounts(domainID *uuid.UUID, paths []string) (map[string]int, error)
	// Delete the page with the given ID, including dependent objects
	Delete(pageID *uuid.UUID) error
	// FetchUpdatePageTitle fetches the title of the provided page based on its URL and updates it in the database,
	// returning if there was any change. If no title can be fetched, the page keeps the one it has, or gets its URL for
	// a title if it has none. The passed page object itself isn't modified
	FetchUpdatePageTitle(domain *data.Domain, page *data.DomainPage) (bool, error)
	// FindByDomainPath finds and returns a page for the specified domain ID and path combination
	FindByDomainPath(domainID *uuid.UUID, path string) (*data.DomainPage, error)
	// FindByID finds and returns a page by its ID
	FindByID(id *uuid.UUID) (*data.DomainPage, error)
	// GetUserSettings returns user's settings for a particular page in the database
	GetUserSettings(pageID, userID *uuid.UUID) (*data.DomainPageUser, error)
	// IncrementCounts increments (or decrements if the value is negative) the page's comment/view counts
	IncrementCounts(pageID *uuid.UUID, incComments, incViews int) error
	// ListAllPageUsers fetches and returns a list of all domain page users for the specified domain page, optionally
	// filtering those only having NotifyNewComments set to true
	ListAllPageUsers(pageID *uuid.UUID, notifyNewCommentsOnly bool) ([]*data.User, error)
	// ListByDomain fetches and returns a list of all pages in the specified domain
	ListByDomain(domainID *uuid.UUID) ([]*data.DomainPage, error)
	// ListByDomainUser fetches and returns a list of domain pages the specified user has rights to in a specific
	// domain.
	//   - domainID is the domain ID to filter the pages by. If nil, returns pages for all domains.
	//   - If superuser == true, includes all domain pages.
	//   - filter is an optional substring to filter the result by.
	//   - sortBy is an optional property name to sort the result by. If empty, sorts by the path.
	//   - dir is the sort direction.
	//   - pageIndex is the page index, if negative, no pagination is applied.
	ListByDomainUser(userID, domainID *uuid.UUID, superuser bool, filter, sortBy string, dir data.SortDirection, pageIndex int) ([]*data.DomainPage, error)
	// Update updates the page by its ID
	Update(page *data.DomainPage) error
	// RegisterView registers a view of the page with the given ID, made with the given request: it increments the
	// page's view count, and records the visit details in the background. Does nothing when page view gathering is
	// disabled
	RegisterView(pageID *uuid.UUID, req *http.Request) error
	// UpsertByDomainPath queries a page, inserting a new page database record if necessary, returning whether the page
	// was added. title is an optional page title, if not provided, it will be fetched from the URL in the background
	UpsertByDomainPath(domain *data.Domain, path, title string) (*data.DomainPage, bool, error)
	// UpdateUserSettings updates user's settings for a particular page in the database
	UpdateUserSettings(pageID, userID *uuid.UUID, notifyNewComments bool) error
}

// PageTitleFetcher is a service for background page title fetching
type PageTitleFetcher interface {
	// Enqueue adds a request to the queue
	Enqueue(domain *data.Domain, page *data.DomainPage)
}

const (
	pageFetchTimeout = 10 * time.Second // Timeout of fetching a page, including the redirects it takes
	pageMaxRedirects = 5                // Max. number of redirects followed when fetching a page
	pageTargetWhat   = "page"           // What a page URL is, in the errTargetBlocked errors of the guarded dialer
)

// pageHTTPClient returns the guarded HTTP client used for fetching domain pages, whose hosts and paths come from users.
// It only connects to public addresses, unless the operator allows private ones or it's an end-to-end test, and follows
// a limited number of redirects
var pageHTTPClient = sync.OnceValue(func() *http.Client {
	return newGuardedHTTPClient(pageFetchTimeout, pageMaxRedirects, pageTargetWhat, func() bool {
		return config.ServerConfig.PrivatePages || config.ServerConfig.Dev.E2e
	})
})

//----------------------------------------------------------------------------------------------------------------------

// pageService is a blueprint PageService implementation
type pageService struct{ dbTxAware }

func (svc *pageService) CommentCounts(domainID *uuid.UUID, paths []string) (map[string]int, error) {
	logger.Debugf("pageService.CommentCounts(%s, [%d items])", domainID, len(paths))

	// Query paths/comment counts
	var dbRecs []struct {
		Path  string `db:"path"`
		Count int    `db:"count_comments"`
	}
	if err := svc.dbx().From("cm_domain_pages").Where(goqu.Ex{"domain_id": domainID}, goqu.I("path").In(paths)).ScanStructs(&dbRecs); err != nil {
		return nil, translateDBErrors("pageService.CommentCounts/ScanStructs", err)
	}

	// Convert the slice into a map
	res := map[string]int{}
	for _, r := range dbRecs {
		res[r.Path] = r.Count
	}

	// Succeeded
	return res, nil
}

func (svc *pageService) Delete(pageID *uuid.UUID) error {
	logger.Debugf("pageService.Delete(%s)", pageID)

	// Delete the page record
	err := persistence.ExecOne(svc.dbx().Delete("cm_domain_pages").Where(goqu.Ex{"id": pageID}))
	if err != nil {
		return translateDBErrors("pageService.Delete/Delete", err)
	}

	// Succeeded
	return nil
}

func (svc *pageService) FetchUpdatePageTitle(domain *data.Domain, page *data.DomainPage) (bool, error) {
	logger.Debugf("pageService.FetchUpdatePageTitle([%s], %s)", &domain.ID, page)

	// Compose the page's URL. Since the path may contain query params, try to split it into a path and a query
	pq := strings.SplitN(page.Path, "?", 2)
	u := &url.URL{Scheme: domain.Scheme(), Host: domain.Host, Path: pq[0]}
	if len(pq) > 1 {
		u.RawQuery = pq[1]
	}

	// Try to fetch the title
	title, err := util.HTMLTitleFromURL(pageHTTPClient(), u)
	if err != nil {
		logger.Warningf("pageService.FetchUpdatePageTitle: failed to fetch title from %s: %v", u, err)

		// Failed, keep the existing title, if any
		if page.Title != "" {
			return false, nil
		}

		// No title yet, just use the URL
		title = u.String()
	}

	// Check if there's a change needed. Use a copy, because the caller may still be using the page in another goroutine
	updated := *page
	updated.WithTitle(title) // Takes care of title truncation
	if updated.Title == page.Title {
		return false, nil
	}

	// Update the title in the database
	if err := persistence.ExecOne(stmtUpdatePageTitle(svc.dbx(), page, updated.Title)); errors.Is(err, sql.ErrNoRows) {
		// The page has been changed or removed in the meantime, so the fetched title is of no use anymore
		return false, nil
	} else if err != nil {
		return false, translateDBErrors("pageService.FetchUpdatePageTitle/Update", err)
	}

	// Succeeded
	return true, nil
}

func (svc *pageService) FindByDomainPath(domainID *uuid.UUID, path string) (*data.DomainPage, error) {
	logger.Debugf("pageService.FindByDomainPath(%s, %q)", domainID, path)

	// Query a page row
	var p data.DomainPage
	if b, err := svc.dbx().From("cm_domain_pages").Where(goqu.Ex{"domain_id": domainID, "path": path}).ScanStruct(&p); err != nil {
		return nil, translateDBErrors("pageService.FindByDomainPath/ScanStruct", err)
	} else if !b {
		return nil, ErrNotFound
	}

	// Succeeded
	return &p, nil
}

func (svc *pageService) FindByID(id *uuid.UUID) (*data.DomainPage, error) {
	logger.Debugf("pageService.FindByID(%s)", id)

	// Query a page row
	var p data.DomainPage
	if b, err := svc.dbx().From("cm_domain_pages").Where(goqu.Ex{"id": id}).ScanStruct(&p); err != nil {
		return nil, translateDBErrors("pageService.FindByID/Scan", err)
	} else if !b {
		return nil, ErrNotFound
	}

	// Succeeded
	return &p, nil
}

func (svc *pageService) GetUserSettings(pageID, userID *uuid.UUID) (*data.DomainPageUser, error) {
	logger.Debugf("pageService.GetUserSettings(%s, %s)", pageID, userID)

	// Start with all defaults
	dpu := data.DefaultDomainPageUser(pageID, userID)

	// Query a row (don't bother if the user is anonymous)
	if *userID != data.AnonymousUser.ID {
		if _, err := svc.dbx().From("cm_domain_pages_users").Where(goqu.Ex{"page_id": pageID, "user_id": userID}).ScanStruct(dpu); err != nil {
			return nil, translateDBErrors("pageService.GetUserSettings/Scan", err)
		}
	}

	// Succeeded
	return dpu, nil
}

func (svc *pageService) IncrementCounts(pageID *uuid.UUID, incComments, incViews int) error {
	logger.Debugf("pageService.IncrementCounts(%s, %d, %d)", pageID, incComments, incViews)

	// Update the page record
	err := persistence.ExecOne(
		svc.dbx().Update("cm_domain_pages").
			Set(goqu.Record{
				"count_comments": goqu.L("? + ?", goqu.I("count_comments"), incComments),
				"count_views":    goqu.L("? + ?", goqu.I("count_views"), incViews),
			}).
			Where(goqu.Ex{"id": pageID}))
	if err != nil {
		return translateDBErrors("pageService.IncrementCounts/Update", err)
	}

	// Succeeded
	return nil
}

func (svc *pageService) ListAllPageUsers(pageID *uuid.UUID, notifyNewCommentsOnly bool) ([]*data.User, error) {
	logger.Debugf("pageService.ListAllPageUsers(%s, %v)", pageID, notifyNewCommentsOnly)

	// Fetch all domain page's users. Order by user ID for stable ordering
	var us []*data.User
	q := svc.dbx().From(goqu.T("cm_domain_pages_users").As("pu")).
		Select("u.*").
		Join(goqu.T("cm_users").As("u"), goqu.On(goqu.Ex{"u.id": goqu.I("pu.user_id")})).
		Where(goqu.Ex{"pu.page_id": pageID}).
		Order(goqu.I("u.id").Asc())
	if notifyNewCommentsOnly {
		q = q.Where(goqu.Ex{"pu.notify_new_comments": true})
	}
	if err := q.ScanStructs(&us); err != nil {
		return nil, translateDBErrors("pageService.ListAllPageUsers/ScanStructs", err)
	}

	// Succeeded
	return us, nil
}

func (svc *pageService) ListByDomain(domainID *uuid.UUID) ([]*data.DomainPage, error) {
	logger.Debugf("pageService.ListByDomain(%s)", domainID)

	// Fetch all domain's pages. Order by page ID for stable ordering
	var ps []*data.DomainPage
	if err := svc.dbx().From("cm_domain_pages").Where(goqu.Ex{"domain_id": domainID}).Order(goqu.I("id").Asc()).ScanStructs(&ps); err != nil {
		return nil, translateDBErrors("pageService.ListByDomain/ScanStructs", err)
	}

	// Succeeded
	return ps, nil
}

func (svc *pageService) ListByDomainUser(userID, domainID *uuid.UUID, superuser bool, filter, sortBy string, dir data.SortDirection, pageIndex int) ([]*data.DomainPage, error) {
	logger.Debugf("pageService.ListByDomainUser(%s, %s, %v, %q, %q, %s, %d)", userID, domainID, superuser, filter, sortBy, dir, pageIndex)

	// Prepare a statement
	q := svc.dbx().From(goqu.T("cm_domain_pages").As("p")).
		Select("p.*").
		Join(goqu.T("cm_domains").As("d"), goqu.On(goqu.Ex{"d.id": goqu.I("p.domain_id")})).
		Where(goqu.Ex{"d.id": domainID})

	// Add filter by domain user unless it's a superuser
	if superuser {
		q = q.SelectAppend(goqu.L("null").As("is_owner"))
	} else {
		// For regular users, only those pages are visible that the user has a domain record for
		q = q.
			SelectAppend(goqu.I("du.is_owner")).
			Join(
				goqu.T("cm_domains_users").As("du"),
				goqu.On(goqu.Ex{"du.domain_id": goqu.I("d.id")}),
			).
			Where(
				goqu.Ex{"du.user_id": userID},
				// For non-owner, non-moderator users, only show pages the user commented on
				goqu.Or(
					goqu.Ex{"du.is_owner": true},
					goqu.Ex{"du.is_moderator": true},
					goqu.L(
						// Work around extra parens not understood by SQLite: https://github.com/doug-martin/goqu/issues/204
						"exists ?",
						svc.dbx().From(goqu.T("cm_comments").As("c")).
							Where(goqu.Ex{"c.page_id": goqu.I("p.id"), "c.user_created": userID})),
				))
	}

	// Add substring filter
	if filter != "" {
		pattern := "%" + strings.ToLower(filter) + "%"
		q = q.Where(goqu.Or(
			goqu.L(`lower("p"."path")`).Like(pattern),
			goqu.L(`lower("p"."title")`).Like(pattern),
		))
	}

	// Configure sorting
	sortIdent := "p.path"
	switch sortBy {
	case "title":
		sortIdent = "p.title"
	case "created":
		sortIdent = "p.ts_created"
	case "countComments":
		sortIdent = "p.count_comments"
	case "countViews":
		sortIdent = "p.count_views"
	}
	q = q.Order(
		dir.ToOrderedExpression(sortIdent),
		goqu.I("p.id").Asc(), // Always add ID for stable ordering
	)

	// Paginate if required
	if pageIndex >= 0 {
		q = q.Limit(util.ResultPageSize).Offset(uint(pageIndex) * util.ResultPageSize)
	}

	// Query pages
	var dbRecs []struct {
		data.DomainPage
		IsOwner sql.NullBool `db:"is_owner"`
	}
	if err := q.ScanStructs(&dbRecs); err != nil {
		return nil, translateDBErrors("pageService.ListByDomainUser/ScanStructs", err)
	}

	// Convert the page list, applying the current user's authorisations
	var ps []*data.DomainPage
	for _, r := range dbRecs {
		ps = append(ps, r.DomainPage.CloneWithClearance(superuser, r.IsOwner.Valid && r.IsOwner.Bool))
	}

	// Succeeded
	return ps, nil
}

func (svc *pageService) Update(page *data.DomainPage) error {
	logger.Debugf("pageService.Update(%s)", page)

	// Update the page record
	err := persistence.ExecOne(svc.dbx().Update("cm_domain_pages").Set(page).Where(goqu.Ex{"id": &page.ID}))
	if err != nil {
		return translateDBErrors("pageService.Update/Update", err)
	}

	// Succeeded
	return nil
}

func (svc *pageService) RegisterView(pageID *uuid.UUID, req *http.Request) error {
	logger.Debugf("pageService.RegisterView(%s, ...)", pageID)

	// Only register the view if page view gathering is enabled
	if config.ServerConfig.Stats.DisablePageViews {
		return nil
	}

	// Increment the page's view count
	if err := svc.IncrementCounts(pageID, 0, 1); err != nil {
		return err
	}

	// Register visit details in the background
	Services.Go(func() { svc.insertPageView(pageID, req) })
	return nil
}

func (svc *pageService) UpsertByDomainPath(domain *data.Domain, path, title string) (*data.DomainPage, bool, error) {
	logger.Debugf("pageService.UpsertByDomainPath(%s, %q, %q)", domain, path, title)

	// Try to insert a page, querying the resulting page. An existing one is left as it is, the no-op update being what
	// makes the query return it
	pOrig := &data.DomainPage{
		ID:          uuid.New(),
		DomainID:    domain.ID,
		Path:        path,
		CreatedTime: time.Now().UTC(),
	}
	pOrig.WithTitle(title) // Takes care of title truncation
	var pResult data.DomainPage
	b, err := svc.dbx().Insert(goqu.T("cm_domain_pages").As("p")).
		Rows(pOrig).
		OnConflict(goqu.DoUpdate("domain_id, path", goqu.C("count_views").Set(goqu.I("p.count_views")))).
		Returning(&pResult).
		Executor().
		ScanStruct(&pResult)
	if err != nil {
		return nil, false, translateDBErrors("pageService.UpsertByDomainPath/ScanStruct", err)
	} else if !b {
		return nil, false, ErrNotFound
	}

	// If the page was added
	added := pOrig.ID == pResult.ID
	if added {
		logger.Debug("pageService.UpsertByDomainPath: page didn't exist, created a new one with ID=%s", &pResult.ID)

		// If no title was provided, fetch it in the background, ignoring possible errors
		if title == "" {
			Services.PageTitleFetcher().Enqueue(domain, &pResult)
		}
	}

	// Succeeded
	return &pResult, added, nil
}

func (svc *pageService) UpdateUserSettings(pageID, userID *uuid.UUID, notifyNewComments bool) error {
	logger.Debugf("pageService.UpdateUserSettings(%s, %s, %v)", pageID, userID, notifyNewComments)

	// Insert or update the record
	dpu := &data.DomainPageUser{
		PageID:            *pageID,
		UserID:            *userID,
		NotifyNewComments: notifyNewComments,
		UpdatedTime:       time.Now().UTC(),
	}
	if err := persistence.ExecOne(svc.dbx().Insert("cm_domain_pages_users").Rows(dpu).OnConflict(goqu.DoUpdate("page_id, user_id", dpu))); err != nil {
		return translateDBErrors("pageService.UpdateUserSettings/Insert", err)
	}

	// Succeeded
	return nil
}

// insertPageView registers a new page visit in the database
// NB: this runs OUTSIDE of any transaction: since this is always a background operation, by no means should the current
// transaction (if any) be shared with it
func (svc *pageService) insertPageView(pageID *uuid.UUID, req *http.Request) {
	logger.Debugf("pageService.insertPageView(%s, ...)", pageID)

	// Extract the remote IP and country
	ip, country := util.UserIPCountry(req, !config.ServerConfig.Logging.FullIPs)

	// Parse the User Agent header
	ua := uasurfer.Parse(util.UserAgent(req))

	// Register the visit
	r := &data.DomainPageView{
		PageID:         *pageID,
		CreatedTime:    time.Now().UTC(),
		Proto:          req.Proto,
		IP:             ip,
		Country:        country,
		BrowserName:    ua.Browser.Name.StringTrimPrefix(),
		BrowserVersion: util.FormatVersion(&ua.Browser.Version),
		OSName:         ua.OS.Name.StringTrimPrefix(),
		OSVersion:      util.FormatVersion(&ua.OS.Version),
		Device:         ua.DeviceType.StringTrimPrefix(),
	}
	if err := persistence.ExecOne(svc.db.Insert("cm_domain_page_views").Rows(r)); err != nil {
		_ = translateDBErrors("pageService.insertPageView/Insert", err)
	}
}

// stmtUpdatePageTitle returns a statement updating nothing but the title of the given page, provided its path and title
// are still the same as in page. Fetching a title takes time, during which the page may get edited or viewed, and that
// mustn't be undone
func stmtUpdatePageTitle(db persistence.DBX, page *data.DomainPage, newTitle string) *goqu.UpdateDataset {
	return db.Update("cm_domain_pages").
		Set(goqu.Record{"title": newTitle}).
		Where(goqu.Ex{"id": &page.ID, "path": page.Path, "title": page.Title})
}

//----------------------------------------------------------------------------------------------------------------------

// newPageTitleFetcher creates a new PageTitleFetcher instance. wg is the wait group to count the requests in, from
// their enqueuing until they're processed or dropped; process is the function processing a single request
func newPageTitleFetcher(wg *sync.WaitGroup, process func(domain *data.Domain, page *data.DomainPage)) *pageTitleFetcher {
	p := &pageTitleFetcher{
		// Buffered, so that a ping sent while the fetcher is busy (not waiting) isn't lost
		incoming: make(chan bool, 1),
		wg:       wg,
		process:  process,
	}
	go p.run()
	return p
}

// pageTitleFetcher is an implementation of PageTitleFetcher
type pageTitleFetcher struct {
	mu       sync.Mutex
	queue    list.List
	incoming chan bool
	wg       *sync.WaitGroup                                  // Wait group counting the requests not yet processed
	process  func(domain *data.Domain, page *data.DomainPage) // Function processing a single request
}

// pageTitleRequest represents page metadata for fetching its title
type pageTitleRequest struct {
	*data.Domain
	*data.DomainPage
}

func (p *pageTitleFetcher) Enqueue(domain *data.Domain, page *data.DomainPage) {
	logger.Debugf("pageTitleFetcher.Enqueue(%s, %s)", domain, page)

	// Enqueue the request
	p.mu.Lock()
	defer p.mu.Unlock()
	p.queue.PushBack(&pageTitleRequest{domain, page})
	p.wg.Add(1)

	// Ping the fetcher, non-blocking
	select {
	case p.incoming <- true:
	default:
	}
}

// clear drops all requests queued and not being processed yet
func (p *pageTitleFetcher) clear() {
	p.mu.Lock()
	defer p.mu.Unlock()
	if n := p.queue.Len(); n > 0 {
		logger.Debugf("pageTitleFetcher: dropping %d queued request(s)", n)
		p.queue.Init()
		p.wg.Add(-n)
	}
}

// run continuously processes the queue
func (p *pageTitleFetcher) run() {
	logger.Debug("Starting pageTitleFetcher")

	// Loop until there are no more requests
	for {
		// Fetch the first request
		var req *pageTitleRequest
		p.mu.Lock()
		if el := p.queue.Front(); el != nil {
			req = p.queue.Remove(el).(*pageTitleRequest)
		} else {
			// The queue is empty, clear the incoming flag, non-blocking
			select {
			case <-p.incoming:
			default:
			}
		}
		p.mu.Unlock()

		// If there's anything to process, execute an page title update
		if req != nil {
			p.process(req.Domain, req.DomainPage)
			p.wg.Done()
		} else {
			// The queue was empty, pause until we get an incoming request
			<-p.incoming
		}
	}
}
