package restapi

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"gitlab.com/comentario/comentario/internal/config"
)

const (
	// placeholderOriginPath is replaced with the path of the base URL, both starting and ending with a "/". Angular
	// forces a "/" prefix in the <base href="...">, hence the whole sequence including the slashes is replaced
	placeholderOriginPath = "/[[[.OriginPath]]]/"

	// placeholderEmbedConfig is replaced with the URL-encoded JSON configuration of the embed widget, see embedConfig.
	// URL encoding leaves no character that would need escaping in a JS string literal (even one nested in another,
	// as with eval-source-map in a dev build), whatever quotes the bundler chose
	placeholderEmbedConfig = "[[[.EmbedConfig]]]"

	// gzipMinSize is the minimum size of the rendered content worth compressing
	gzipMinSize = 1024
)

// embedConfig is the configuration of the embed widget, injected into comentario.js
type embedConfig struct {
	Origin string `json:"origin"` // Base URL of the instance, without a trailing slash
	CDN    string `json:"cdn"`    // CDN URL, without a trailing slash
}

// renderedFile is a static file prepared for serving: placeholders replaced, compressed, and fingerprinted
type renderedFile struct {
	modTime time.Time // Modification time of the source file
	size    int64     // Size of the source file
	vars    string    // Fingerprint of the placeholder values the file was rendered with
	plain   []byte    // Rendered content
	gzipped []byte    // Gzip-compressed rendered content, nil if compression doesn't pay off
	etag    string    // Strong ETag of the rendered content, quoted
}

// renderedFileCache caches rendered files by their full path. An entry is reused as long as the source file's
// modification time and size stay the same, so a rebuilt frontend (e.g. by a watch build) is picked up without a restart
type renderedFileCache struct {
	mu sync.Mutex
	m  map[string]*renderedFile
}

// renderedFiles is the cache of all rendered static files
var renderedFiles = &renderedFileCache{m: map[string]*renderedFile{}}

// get returns the rendered file for the given path and its file info, rendering it if there's no up-to-date cache
// entry for it
func (c *renderedFileCache) get(filename string, fi os.FileInfo) (*renderedFile, error) {
	replacements := placeholderReplacements()
	vars := strings.Join(replacements, "\x00")

	c.mu.Lock()
	defer c.mu.Unlock()

	// Reuse the cached entry if it's still current
	if rf, ok := c.m[filename]; ok && rf.modTime.Equal(fi.ModTime()) && rf.size == fi.Size() && rf.vars == vars {
		return rf, nil
	}

	// Render the file anew
	logger.Debugf("Rendering static file %q", filename)
	b, err := os.ReadFile(filename)
	if err != nil {
		return nil, err
	}
	rf := &renderedFile{
		modTime: fi.ModTime(),
		size:    fi.Size(),
		vars:    vars,
		plain:   []byte(strings.NewReplacer(replacements...).Replace(string(b))),
	}
	sum := sha256.Sum256(rf.plain)
	rf.etag = `"` + base64.RawURLEncoding.EncodeToString(sum[:16]) + `"`

	// Compress the content, if it pays off
	if len(rf.plain) >= gzipMinSize {
		if gz, err := gzipBytes(rf.plain); err != nil {
			return nil, err
		} else if len(gz) < len(rf.plain) {
			rf.gzipped = gz
		}
	}

	c.m[filename] = rf
	return rf, nil
}

// placeholderReplacements returns the old/new string pairs for replacing placeholders in static files, according to
// the current server configuration
func placeholderReplacements() []string {
	baseURL := config.ServerConfig.ParsedBaseURL()

	// Make sure the origin path ends with a "/" (it always starts with one)
	originPath := baseURL.Path
	if !strings.HasSuffix(originPath, "/") {
		originPath += "/"
	}

	// Marshalling a struct of strings can't fail
	cfg, _ := json.Marshal(embedConfig{
		Origin: strings.TrimSuffix(baseURL.String(), "/"),
		CDN:    strings.TrimSuffix(config.ServerConfig.ParsedCDNURL().String(), "/"),
	})
	return []string{
		placeholderOriginPath, originPath,
		placeholderEmbedConfig, url.PathEscape(string(cfg)),
	}
}

// gzipBytes returns the given data compressed with gzip
func gzipBytes(b []byte) ([]byte, error) {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.BestCompression)
	if err != nil {
		return nil, err
	}

	// Close the writer even if the write fails
	_, werr := zw.Write(b)
	if err := errors.Join(werr, zw.Close()); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// acceptsGzip returns whether the request's Accept-Encoding header allows a gzip-encoded response
func acceptsGzip(r *http.Request) bool {
	for _, h := range r.Header.Values("Accept-Encoding") {
		for item := range strings.SplitSeq(h, ",") {
			coding, params, _ := strings.Cut(item, ";")
			if coding = strings.ToLower(strings.TrimSpace(coding)); coding != "gzip" && coding != "*" {
				continue
			}

			// The coding is acceptable unless its quality value is zero
			q := 1.0
			for p := range strings.SplitSeq(params, ";") {
				if k, v, ok := strings.Cut(strings.TrimSpace(p), "="); ok && strings.EqualFold(strings.TrimSpace(k), "q") {
					if f, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil {
						q = f
					}
				}
			}
			return q > 0
		}
	}
	return false
}
