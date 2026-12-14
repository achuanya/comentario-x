package svc

import (
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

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
