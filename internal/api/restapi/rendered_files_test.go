package restapi

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

// serveRendered runs serveRenderedFile for the given file and returns the recorded response. The optional headers are
// given as name/value pairs
func serveRendered(filePath string, headers ...string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodGet, "http://example.com/whatever", nil)
	for i := 0; i+1 < len(headers); i += 2 {
		r.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	serveRenderedFile(filePath, rec, r)
	return rec
}

// gunzip decompresses the given data, failing the test on error
func gunzip(t *testing.T, b []byte) string {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		t.Fatalf("gzip.NewReader() failed: %v", err)
	}
	d, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("failed to decompress: %v", err)
	}
	return string(d)
}

func Test_serveRenderedFile(t *testing.T) {
	tests := []struct {
		name       string
		baseURL    string
		cdnURL     string
		filePath   string
		wantStatus int
		wantBody   string
		wantCTPfx  string // Expected Content-Type prefix; not checked if empty
		wantCache  string // Expected Cache-Control; not checked if empty
	}{
		{
			name: "no placeholders", baseURL: "http://example.com/", filePath: "plain.txt",
			wantStatus: http.StatusOK, wantBody: plainContent, wantCTPfx: "text/plain", wantCache: "public, max-age=300",
		},
		{
			name: "unknown extension", baseURL: "http://example.com/", filePath: "data.zzunknown",
			wantStatus: http.StatusOK, wantBody: unknownContent, wantCTPfx: "text/plain",
		},
		{
			name: "index, root base", baseURL: "http://example.com/", filePath: "en/index.html",
			wantStatus: http.StatusOK, wantBody: `<base href="/en/"><link rel="icon" href="../favicon.ico">`,
			wantCTPfx: "text/html", wantCache: "no-cache",
		},
		{
			name: "index, subpath base", baseURL: "http://example.com/sub", filePath: "en/index.html",
			wantStatus: http.StatusOK, wantBody: `<base href="/sub/en/"><link rel="icon" href="../favicon.ico">`,
			wantCTPfx: "text/html", wantCache: "no-cache",
		},
		{
			name: "embed, root base", baseURL: "http://example.com/", filePath: "comentario.js",
			wantStatus: http.StatusOK,
			wantBody: `const cfg = JSON.parse(decodeURIComponent('` +
				`%7B%22origin%22:%22http:%2F%2Fexample.com%22%2C%22cdn%22:%22http:%2F%2Fexample.com%22%7D'));`,
			wantCTPfx: "text/javascript", wantCache: "public, max-age=300",
		},
		{
			name: "embed, subpath base and CDN", baseURL: "http://example.com/sub/", cdnURL: "https://cdn.example.com/assets",
			filePath: "comentario.js", wantStatus: http.StatusOK,
			wantBody: `const cfg = JSON.parse(decodeURIComponent('` +
				`%7B%22origin%22:%22http:%2F%2Fexample.com%2Fsub%22%2C%22cdn%22:%22https:%2F%2Fcdn.example.com%2Fassets%22%7D'));`,
		},
		{
			name: "nonexistent file", baseURL: "http://example.com/", filePath: "no/such/file.html",
			wantStatus: http.StatusNotFound,
		},
		{
			name: "directory instead of file", baseURL: "http://example.com/", filePath: "en",
			wantStatus: http.StatusInternalServerError,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setupServerConfig(t, tt.baseURL, tt.cdnURL, makeStaticDir(t))
			rec := serveRendered(tt.filePath)

			if rec.Code != tt.wantStatus {
				t.Errorf("serveRenderedFile() got status = %v, want %v", rec.Code, tt.wantStatus)
			}
			if tt.wantBody != "" {
				if got := rec.Body.String(); got != tt.wantBody {
					t.Errorf("serveRenderedFile() got body = %q, want %q", got, tt.wantBody)
				}
				if want, got := strconv.Itoa(rec.Body.Len()), rec.Header().Get("Content-Length"); got != want {
					t.Errorf("serveRenderedFile() got Content-Length = %q, want %q", got, want)
				}
				if rec.Header().Get("ETag") == "" {
					t.Error("serveRenderedFile() got no ETag")
				}
			}
			if tt.wantCTPfx != "" {
				if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, tt.wantCTPfx) {
					t.Errorf("serveRenderedFile() got Content-Type = %q, want it to start with %q", got, tt.wantCTPfx)
				}
			}
			if tt.wantCache != "" {
				if got := rec.Header().Get("Cache-Control"); got != tt.wantCache {
					t.Errorf("serveRenderedFile() got Cache-Control = %q, want %q", got, tt.wantCache)
				}
			}
		})
	}
}

func Test_serveRenderedFile_compression(t *testing.T) {
	setupServerConfig(t, "http://example.com/", "", makeStaticDir(t))

	t.Run("compressed when accepted", func(t *testing.T) {
		rec := serveRendered("comentario-fonts.css", "Accept-Encoding", "br, gzip;q=0.8")
		if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
			t.Fatalf("got Content-Encoding = %q, want \"gzip\"", got)
		}
		if got := gunzip(t, rec.Body.Bytes()); got != fontsCSSContent {
			t.Errorf("got decompressed body = %q, want %q", got, fontsCSSContent)
		}
		if got := rec.Header().Get("Vary"); got != "Accept-Encoding" {
			t.Errorf("got Vary = %q, want \"Accept-Encoding\"", got)
		}
		if got := rec.Header().Get("ETag"); !strings.HasSuffix(got, `-gz"`) {
			t.Errorf("got ETag = %q, want a gzip variant one", got)
		}
	})

	t.Run("plain when not accepted", func(t *testing.T) {
		rec := serveRendered("comentario-fonts.css", "Accept-Encoding", "gzip;q=0")
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Errorf("got Content-Encoding = %q, want none", got)
		}
		if got := rec.Body.String(); got != fontsCSSContent {
			t.Errorf("got body = %q, want %q", got, fontsCSSContent)
		}
		if got := rec.Header().Get("Vary"); got != "Accept-Encoding" {
			t.Errorf("got Vary = %q, want \"Accept-Encoding\"", got)
		}
	})

	t.Run("small file never compressed", func(t *testing.T) {
		rec := serveRendered("comentario.js", "Accept-Encoding", "gzip")
		if got := rec.Header().Get("Content-Encoding"); got != "" {
			t.Errorf("got Content-Encoding = %q, want none", got)
		}
		if got := rec.Header().Get("Vary"); got != "" {
			t.Errorf("got Vary = %q, want none", got)
		}
	})
}

func Test_serveRenderedFile_conditional(t *testing.T) {
	setupServerConfig(t, "http://example.com/", "", makeStaticDir(t))

	for _, ae := range []string{"", "gzip"} {
		t.Run("Accept-Encoding="+ae, func(t *testing.T) {
			first := serveRendered("comentario-fonts.css", "Accept-Encoding", ae)
			etag := first.Header().Get("ETag")

			// A matching ETag gives a Not Modified
			rec := serveRendered("comentario-fonts.css", "Accept-Encoding", ae, "If-None-Match", etag)
			if rec.Code != http.StatusNotModified {
				t.Errorf("got status = %v, want %v", rec.Code, http.StatusNotModified)
			}
			if rec.Body.Len() != 0 {
				t.Errorf("got body of %d bytes, want none", rec.Body.Len())
			}

			// A stale ETag gives the full content
			if rec := serveRendered("comentario-fonts.css", "Accept-Encoding", ae, "If-None-Match", `"stale"`); rec.Code != http.StatusOK {
				t.Errorf("got status = %v, want %v", rec.Code, http.StatusOK)
			}
		})
	}

	t.Run("ETag of the other variant doesn't match", func(t *testing.T) {
		gzETag := serveRendered("comentario-fonts.css", "Accept-Encoding", "gzip").Header().Get("ETag")
		if rec := serveRendered("comentario-fonts.css", "If-None-Match", gzETag); rec.Code != http.StatusOK {
			t.Errorf("got status = %v, want %v", rec.Code, http.StatusOK)
		}
	})
}

func Test_serveRenderedFile_cacheInvalidation(t *testing.T) {
	dir := makeStaticDir(t)
	setupServerConfig(t, "http://example.com/", "", dir)
	filename := filepath.Join(dir, "en", "index.html")

	first := serveRendered("en/index.html")

	// Overwrite the file directly behind the cache's back, keeping its size and modification time: the cached
	// rendition must be served
	fi, err := os.Stat(filename)
	if err != nil {
		t.Fatal(err)
	}
	same := strings.Replace(indexContent, "favicon", "FAVICON", 1)
	if err := os.WriteFile(filename, []byte(same), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filename, fi.ModTime(), fi.ModTime()); err != nil {
		t.Fatal(err)
	}
	if got := serveRendered("en/index.html"); got.Body.String() != first.Body.String() {
		t.Errorf("got body = %q, want the cached one %q", got.Body.String(), first.Body.String())
	}

	// Change the modification time: the file must be rendered anew
	if err := os.Chtimes(filename, time.Now(), fi.ModTime().Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	got := serveRendered("en/index.html")
	if want := `<base href="/en/"><link rel="icon" href="../FAVICON.ico">`; got.Body.String() != want {
		t.Errorf("got body = %q, want %q", got.Body.String(), want)
	}
	if got.Header().Get("ETag") == first.Header().Get("ETag") {
		t.Error("got the same ETag after the content changed")
	}

	// Change the base URL: the file must be rendered anew as well
	setupServerConfig(t, "http://example.com/new", "", dir)
	if want, got := `<base href="/new/en/"><link rel="icon" href="../FAVICON.ico">`, serveRendered("en/index.html").Body.String(); got != want {
		t.Errorf("got body = %q, want %q", got, want)
	}
}

func Test_placeholderReplacements_escaping(t *testing.T) {
	setupServerConfig(t, "http://example.com/it's", "", "")
	got := placeholderReplacements()
	if len(got) != 4 || got[2] != placeholderEmbedConfig {
		t.Fatalf("placeholderReplacements() got %q, want 2 pairs with the embed config second", got)
	}

	// The value must be safe inside a JS string literal of any quotes, even when nested in another one
	if i := strings.IndexAny(got[3], `'"\`+"`<>\n"); i >= 0 {
		t.Errorf("placeholderReplacements() got embed config %q with an unsafe character at %d", got[3], i)
	}
}

func Test_acceptsGzip(t *testing.T) {
	tests := []struct {
		name   string
		values []string
		want   bool
	}{
		{"no header          ", nil, false},
		{"empty              ", []string{""}, false},
		{"gzip               ", []string{"gzip"}, true},
		{"uppercase          ", []string{"GZIP"}, true},
		{"among others       ", []string{"br, gzip, deflate"}, true},
		{"with quality       ", []string{"br;q=1.0, gzip;q=0.5"}, true},
		{"quality zero       ", []string{"gzip;q=0"}, false},
		{"quality zero spaces", []string{"gzip ; q = 0.000"}, false},
		{"wildcard           ", []string{"*"}, true},
		{"wildcard, zero     ", []string{"*;q=0"}, false},
		{"other codings only ", []string{"br, deflate"}, false},
		{"x-gzip isn't gzip  ", []string{"x-gzip"}, false},
		{"second header line ", []string{"br", "gzip"}, true},
		{"bad quality ignored", []string{"gzip;q=abc"}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "http://example.com/", nil)
			for _, v := range tt.values {
				r.Header.Add("Accept-Encoding", v)
			}
			if got := acceptsGzip(r); got != tt.want {
				t.Errorf("acceptsGzip() = %v, want %v", got, tt.want)
			}
		})
	}
}
