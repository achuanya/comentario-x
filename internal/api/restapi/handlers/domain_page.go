package handlers

import (
	"net/http"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func DomainPageDelete(params api_general.DomainPageDeleteParams, user *data.User) middleware.Responder {
	// Fetch the page and the domain user
	page, domain, domainUser, errm := domainPageGetDomainUser(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Make sure the user is at least a domain owner
	if errm := Verifier.UserCanManageDomain(user, domainUser); errm != nil {
		return errm
	}

	// Delete the page, along with its comments
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.PageService(tx).Delete(&page.ID); err != nil {
			return err
		}

		// Record the action
		return audit(tx, user, params.HTTPRequest, svc.AuditPageEvent("page.delete", domain, page, domainPageAuditCounts(page)))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainPageDeleteNoContent()
}

func DomainPageGet(params api_general.DomainPageGetParams, user *data.User) middleware.Responder {
	// Fetch the page and the domain user
	page, _, domainUser, errm := domainPageGetDomainUser(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainPageGetOK().
		WithPayload(&api_general.DomainPageGetOKBody{
			// Apply the current user's authorisations
			Page: page.CloneWithClearance(user.IsSuperuser, domainUser.IsAnOwner()).ToDTO(),
		})
}

func DomainPageList(params api_general.DomainPageListParams, user *data.User) middleware.Responder {
	// Extract domain ID
	domainID, errm := parseUUID(params.Domain)
	if errm != nil {
		return errm
	}

	// Fetch pages the user has access to
	ps, err := svc.Services.PageService(nil).ListByDomainUser(
		&user.ID,
		domainID,
		user.IsSuperuser,
		conv.Value(params.Filter),
		conv.Value(params.SortBy),
		data.SortDirection(conv.Value(params.SortDesc)),
		data.PageIndex(params.Page))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainPageListOK().
		WithPayload(&api_general.DomainPageListOKBody{
			Pages: data.SliceToDTOs[*data.DomainPage, *models.DomainPage](ps),
		})
}

func DomainPageMoveData(params api_general.DomainPageMoveDataParams, user *data.User) middleware.Responder {
	// Fetch the source page and the domain user
	pgSrc, domSrc, du, errm := domainPageGetDomainUser(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Make sure the user is at least a domain owner
	if errm := Verifier.UserCanManageDomain(user, du); errm != nil {
		return errm
	}

	// Fetch the target page and the domain user
	pgTgt, domTgt, _, errm := domainPageGetDomainUser(params.Body.TargetPageID, user)
	if errm != nil {
		return errm
	}

	// Make sure target != source
	if pgTgt.ID == pgSrc.ID {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("target page is the same as the source")
	}

	// Make sure the pages are on the same domain
	if domSrc.ID != domTgt.ID {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("target page is on a different domain")
	}

	// Move the page data
	err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		ps := svc.Services.PageService(tx)
		return util.RunCheckErr([]util.ErrFunc{
			// Move comments
			func() error { return svc.Services.CommentService(tx).MoveToPage(&pgSrc.ID, &pgTgt.ID) },
			// Move page views
			func() error { return svc.Services.StatsService(tx).MovePageViews(&pgSrc.ID, &pgTgt.ID) },
			// Update target page metrics
			func() error { return ps.IncrementCounts(&pgTgt.ID, int(pgSrc.CountComments), int(pgSrc.CountViews)) },
			// Remove the source page
			func() error { return ps.Delete(&pgSrc.ID) },
			// Record the action
			func() error {
				details := domainPageAuditCounts(pgSrc)
				details["targetPageId"] = pgTgt.ID
				details["targetPath"] = pgTgt.Path
				return audit(tx, user, params.HTTPRequest, svc.AuditPageEvent("page.move", domSrc, pgSrc, details))
			},
		})
	})
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainPageMoveDataNoContent()
}

func DomainPageUpdate(params api_general.DomainPageUpdateParams, user *data.User) middleware.Responder {
	// Fetch the page and the domain user
	page, domain, domainUser, errm := domainPageGetDomainUser(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Make sure the user is allowed to moderate page
	if errm := Verifier.UserCanModerateDomain(user, domainUser); errm != nil {
		return errm
	}

	// Keep the properties as they are now, to record what has changed
	oldPage := *page

	// If the path is changing
	newPath := string(params.Body.Path)
	if page.Path != newPath {
		// Verify the user can manage the domain
		if errm := Verifier.UserCanManageDomain(user, domainUser); errm != nil {
			return errm
			// Verify the path is not used by another page yet
		} else if errm := Verifier.DomainPageCanUpdatePathTo(page, newPath); errm != nil {
			return errm
		}
	}

	// If the title is changing
	page.WithTitle(params.Body.Title) // Takes care of title truncation
	if page.Title != oldPage.Title {
		// Verify the user can manage the domain
		if errm := Verifier.UserCanManageDomain(user, domainUser); errm != nil {
			return errm
		}
	}

	// Update the page
	newRO := conv.Value(params.Body.IsReadonly)
	if errm := domainPageUpdateFetchTitle(domain, &oldPage, page.WithIsReadonly(newRO).WithPath(newPath), user, params.HTTPRequest); errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainPageUpdateNoContent()
}

func DomainPageUpdateTitle(params api_general.DomainPageUpdateTitleParams, user *data.User) middleware.Responder {
	// Fetch the page and the domain user
	page, domain, domainUser, errm := domainPageGetDomainUser(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Make sure the user is allowed to update page
	if errm := Verifier.UserCanManageDomain(user, domainUser); errm != nil {
		return errm
	}

	// Update the page title
	if changed, err := svc.Services.PageService(nil).FetchUpdatePageTitle(domain, page); err != nil {
		return newError(err)

	} else {
		// Succeeded
		return api_general.NewDomainPageUpdateTitleOK().
			WithPayload(&api_general.DomainPageUpdateTitleOKBody{Changed: changed})
	}
}

// domainPageGetDomainUser parses a string UUID and fetches the corresponding page, domain, and domain user, verifying
// the domain user exists
func domainPageGetDomainUser(pageID strfmt.UUID, user *data.User) (*data.DomainPage, *data.Domain, *data.DomainUser, *exmodels.Error) {
	// Extract domain page ID
	pageUUID, errm := parseUUID(pageID)
	if errm != nil {
		return nil, nil, nil, errm
	}

	// Fetch page
	page, err := svc.Services.PageService(nil).FindByID(pageUUID)
	if err != nil {
		return nil, nil, nil, newError(err)
	}

	// Find the page's domain and user
	domain, domainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(&page.DomainID, &user.ID, false)
	if err != nil {
		return nil, nil, nil, newError(err)
	}

	// If no user record is present, the user isn't allowed to view the page at all (unless it's a superuser): respond
	// with Not Found as if the page doesn't exist
	if !user.IsSuperuser && domainUser == nil {
		return nil, nil, nil, exmodels.ErrorNotFound
	}

	// Succeeded
	return page, domain, domainUser, nil
}

// domainPageAuditCounts returns the details of an audit entry about the given page's comments and views going away
// with it
func domainPageAuditCounts(p *data.DomainPage) data.AuditDetails {
	return data.AuditDetails{"countComments": p.CountComments, "countViews": p.CountViews}
}

// domainPageUpdateFetchTitle updates the page data, recording the changes the given user has made to oldPage, and
// initiates a title fetch-and-update in the background if the page has no title set
func domainPageUpdateFetchTitle(domain *data.Domain, oldPage, page *data.DomainPage, user *data.User, r *http.Request) *exmodels.Error {
	// Update the page record
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.PageService(tx).Update(page); err != nil {
			return err
		}

		// Collect what has changed, if anything
		changes := data.AuditChanges{}.
			Add("path", oldPage.Path, page.Path).
			Add("title", oldPage.Title, page.Title).
			Add("isReadonly", oldPage.IsReadonly, page.IsReadonly)
		if len(changes) == 0 {
			return nil
		}

		// Post an audit record
		return audit(tx, user, r, svc.AuditPageEvent("page.update", domain, page, changes.Details()))
	}); err != nil {
		return newError(err)
	}

	// If no title was provided, fetch it in the background, ignoring possible errors
	if page.Title == "" {
		svc.Services.PageTitleFetcher().Enqueue(domain, page)
	}

	// Succeeded
	return nil
}
