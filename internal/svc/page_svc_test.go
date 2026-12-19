package svc

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
)

func TestPageHTTPClient(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) }))
	defer srv.Close()

	origPrivate, origE2e := config.ServerConfig.PrivatePages, config.ServerConfig.Dev.E2e
	defer func() { config.ServerConfig.PrivatePages, config.ServerConfig.Dev.E2e = origPrivate, origE2e }()

	if pageHTTPClient().Timeout <= 0 {
		t.Error("the client has no timeout")
	}

	tests := []struct {
		name        string
		private     bool
		e2e         bool
		wantBlocked bool
	}{
		{"Private addresses blocked by default", false, false, true},
		{"Allowed by the operator", true, false, false},
		{"Allowed in end-to-end tests", false, true, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			config.ServerConfig.PrivatePages, config.ServerConfig.Dev.E2e = tt.private, tt.e2e
			resp, err := pageHTTPClient().Get(srv.URL)
			if err == nil {
				_ = resp.Body.Close()
			}
			if _, blocked := errors.AsType[*errTargetBlocked](err); blocked != tt.wantBlocked {
				t.Errorf("got error %v, want blocked = %v", err, tt.wantBlocked)
			}
		})
	}
}

// TestPageService_FetchUpdatePageTitle_keepsTitle checks a page whose title can't be fetched keeps the one it has. The
// service has no database, so an attempt to update the page would panic
func TestPageService_FetchUpdatePageTitle_keepsTitle(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		if r.URL.Path == "/missing" {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte("<title>Not found</title>"))
		}
	}))
	defer srv.Close()

	orig := config.ServerConfig.PrivatePages
	defer func() { config.ServerConfig.PrivatePages = orig }()

	tests := []struct {
		name    string
		path    string
		private bool
	}{
		{"missing page", "/missing", true},
		{"no title in document", "/untitled", true},
		{"blocked address", "/untitled", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			config.ServerConfig.PrivatePages = tt.private
			domain := &data.Domain{Host: strings.TrimPrefix(srv.URL, "http://")}
			page := &data.DomainPage{Path: tt.path, Title: "Precious"}
			changed, err := (&pageService{}).FetchUpdatePageTitle(domain, page)
			if err != nil || changed {
				t.Errorf("FetchUpdatePageTitle() = (%v, %v), want (false, nil)", changed, err)
			}
			if page.Title != "Precious" {
				t.Errorf("page title = %q, want it unchanged", page.Title)
			}
		})
	}
}

func Test_stmtUpdatePageTitle(t *testing.T) {
	sqlDB, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatalf("sql.Open() error = %v", err)
	}
	sqlDB.SetMaxOpenConns(1) // Every connection would get a database of its own
	defer func() { _ = sqlDB.Close() }()
	if _, err := sqlDB.Exec("create table cm_domain_pages (id uuid primary key, path text, title text, is_readonly boolean, count_comments integer, count_views integer)"); err != nil {
		t.Fatalf("db.Exec() error = %v", err)
	}
	db := goqu.New("sqlite3ex", sqlDB)

	// The page as it was when the fetching started. The records below have since got other counts and flags
	fetched := data.DomainPage{Path: "/old", Title: "Old"}
	tests := []struct {
		name      string
		path      string
		title     string
		wantErr   error
		wantTitle string
	}{
		{"unchanged page", "/old", "Old", nil, "New"},
		{"path changed meanwhile", "/new", "Old", sql.ErrNoRows, "Old"},
		{"title changed meanwhile", "/old", "Custom", sql.ErrNoRows, "Custom"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			page := fetched
			page.ID = uuid.New()
			rec := goqu.Record{"id": &page.ID, "path": tt.path, "title": tt.title, "is_readonly": true, "count_comments": 5, "count_views": 42}
			if err := persistence.ExecOne(db.Insert("cm_domain_pages").Rows(rec)); err != nil {
				t.Fatalf("failed to insert page: %v", err)
			}

			if err := persistence.ExecOne(stmtUpdatePageTitle(db, &page, "New")); !errors.Is(err, tt.wantErr) {
				t.Fatalf("update error = %v, want %v", err, tt.wantErr)
			}

			var got struct {
				Path       string `db:"path"`
				Title      string `db:"title"`
				IsReadonly bool   `db:"is_readonly"`
				Comments   int    `db:"count_comments"`
				Views      int    `db:"count_views"`
			}
			if _, err := db.From("cm_domain_pages").Where(goqu.Ex{"id": &page.ID}).ScanStruct(&got); err != nil {
				t.Fatalf("failed to fetch page: %v", err)
			}
			if got.Path != tt.path || got.Title != tt.wantTitle || !got.IsReadonly || got.Comments != 5 || got.Views != 42 {
				t.Errorf("got page %+v, want title %q and the rest unchanged", got, tt.wantTitle)
			}
		})
	}
}

// titleFetchRecorder is a pageTitleFetcher request processor recording the paths of the pages it's been given. If gate
// is set, it's held on every request until gate yields, after signalling started
type titleFetchRecorder struct {
	mu      sync.Mutex
	paths   []string
	started chan string
	gate    chan struct{}
}

func (r *titleFetchRecorder) process(_ *data.Domain, page *data.DomainPage) {
	if r.gate != nil {
		r.started <- page.Path
		<-r.gate
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.paths = append(r.paths, page.Path)
}

func (r *titleFetchRecorder) processed() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.paths)
}

// newGatedTitleFetchRecorder returns a recorder holding every request until it's let through
func newGatedTitleFetchRecorder() *titleFetchRecorder {
	return &titleFetchRecorder{started: make(chan string, 1), gate: make(chan struct{})}
}

// enqueueTitleFetches enqueues requests for pages with the given paths
func enqueueTitleFetches(p *pageTitleFetcher, paths ...string) {
	domain := &data.Domain{Host: "example.com"}
	for _, path := range paths {
		p.Enqueue(domain, &data.DomainPage{Path: path})
	}
}

// waitDone waits for the wait group, failing the test if that takes too long
func waitDone(t *testing.T, wg *sync.WaitGroup) {
	t.Helper()
	select {
	case <-waitChan(wg):
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for the requests to be processed")
	}
}

// waitChan returns a channel closed once the wait group is done
func waitChan(wg *sync.WaitGroup) <-chan struct{} {
	done := make(chan struct{})
	go func() {
		wg.Wait()
		close(done)
	}()
	return done
}

func TestPageTitleFetcher_processesInOrder(t *testing.T) {
	var wg sync.WaitGroup
	rec := &titleFetchRecorder{}
	p := newPageTitleFetcher(&wg, rec.process)

	want := []string{"/a", "/b", "/c", "/d", "/e"}
	enqueueTitleFetches(p, want...)
	waitDone(t, &wg)
	if got := rec.processed(); !slices.Equal(got, want) {
		t.Errorf("processed %v, want %v", got, want)
	}
}

func TestPageTitleFetcher_wakesUpWhenIdle(t *testing.T) {
	var wg sync.WaitGroup
	rec := &titleFetchRecorder{}
	p := newPageTitleFetcher(&wg, rec.process)

	// Enqueue the requests one by one, each after the previous one is done, so that each arrives at an idle fetcher,
	// at whichever point of going idle it is: none of the wake-up pings may get lost
	const n = 1000
	for i := range n {
		enqueueTitleFetches(p, fmt.Sprintf("/%d", i))
		waitDone(t, &wg)
	}
	if got := len(rec.processed()); got != n {
		t.Errorf("processed %d requests, want %d", got, n)
	}
}

func TestPageTitleFetcher_countsUntilProcessed(t *testing.T) {
	var wg sync.WaitGroup
	rec := newGatedTitleFetchRecorder()
	p := newPageTitleFetcher(&wg, rec.process)

	enqueueTitleFetches(p, "/a")
	<-rec.started
	done := waitChan(&wg)
	select {
	case <-done:
		t.Fatal("wait group done while the request is still being processed")
	case <-time.After(50 * time.Millisecond):
	}

	close(rec.gate)
	waitDone(t, &wg)
	if got := rec.processed(); !slices.Equal(got, []string{"/a"}) {
		t.Errorf("processed %v, want [/a]", got)
	}
}

func TestPageTitleFetcher_clear(t *testing.T) {
	tests := []struct {
		name   string
		busy   bool     // Whether a request is being processed during clear()
		queued []string // Paths of the requests queued at clear()
		want   []string // Paths of the requests processed in the end, before the one enqueued after clear()
	}{
		{"idle, nothing queued", false, nil, nil},
		{"busy, nothing queued", true, nil, []string{"/busy"}},
		{"busy, one queued", true, []string{"/q1"}, []string{"/busy"}},
		{"busy, several queued", true, []string{"/q1", "/q2", "/q3"}, []string{"/busy"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var wg sync.WaitGroup
			rec := newGatedTitleFetchRecorder()
			p := newPageTitleFetcher(&wg, rec.process)

			// Occupy the fetcher, if needed, and queue up the requests behind it
			if tt.busy {
				enqueueTitleFetches(p, "/busy")
				<-rec.started
			}
			enqueueTitleFetches(p, tt.queued...)

			// Drop the queued requests, then let the one in progress finish: that must be all there's to wait for
			p.clear()
			close(rec.gate)
			waitDone(t, &wg)
			if got := rec.processed(); !slices.Equal(got, tt.want) {
				t.Errorf("processed %v, want %v", got, tt.want)
			}

			// The fetcher must remain functional. The gate is open now, and started has room for the request's signal
			enqueueTitleFetches(p, "/after")
			waitDone(t, &wg)
			if got := rec.processed(); !slices.Equal(got, append(tt.want, "/after")) {
				t.Errorf("processed %v, want %v", got, append(tt.want, "/after"))
			}
		})
	}
}
