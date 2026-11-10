package config

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jessevdk/go-flags"
	"gitlab.com/comentario/comentario/internal/util"
)

func mustParseURL(s string) *url.URL {
	if u, err := url.Parse(s); err != nil {
		panic(err)
	} else {
		return u
	}
}

func TestServerConfiguration_PathOfBaseURL(t *testing.T) {
	tests := []struct {
		name     string
		baseURL  string
		path     string
		wantOK   bool
		wantPath string
	}{
		{"domain root, empty        ", "http://api.test/", "", false, ""},
		{"domain root, root         ", "http://api.test/", "/", true, ""},
		{"subpath, empty            ", "http://api.test/some/path", "", false, ""},
		{"subpath, root             ", "http://api.test/some/path", "/", false, ""},
		{"subpath, same path, with /", "http://api.test/some/path", "/some/path", true, ""},
		{"subpath, same path, no /  ", "http://api.test/some/path", "some/path", false, ""},
		{"subpath, deep path, with /", "http://api.test/some/path", "/some/path/subpath", true, "subpath"},
		{"subpath, deep path, no /  ", "http://api.test/some/path", "some/path/subpath", false, ""},
	}
	for _, tt := range tests {
		sc := ServerConfiguration{parsedBaseURL: mustParseURL(tt.baseURL)}
		t.Run(tt.name, func(t *testing.T) {
			gotOK, gotPath := sc.PathOfBaseURL(tt.path)
			if gotOK != tt.wantOK {
				t.Errorf("PathOfBaseURL() got OK = %v, want %v", gotOK, tt.wantOK)
			}
			if gotPath != tt.wantPath {
				t.Errorf("PathOfBaseURL() got path = %v, want %v", gotPath, tt.wantPath)
			}
		})
	}
}

func TestServerConfiguration_URLFor(t *testing.T) {
	tests := []struct {
		name        string
		base        string
		path        string
		queryParams map[string]string
		want        string
	}{
		{"Root, no params ", "http://ace.of.base:1234", "", nil, "http://ace.of.base:1234/"},
		{"Root with params", "http://basics/", "", map[string]string{"foo": "bar"}, "http://basics/?foo=bar"},
		{"Path, no params ", "https://microsoft.qq:14/", "user/must/suffer", nil, "https://microsoft.qq:14/user/must/suffer"},
		{"Path with params", "https://yellow/submarine", "strawberry/fields", map[string]string{"baz": "   "}, "https://yellow/submarine/strawberry/fields?baz=+++"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := ServerConfiguration{parsedBaseURL: mustParseURL(tt.base)}
			if got := sc.URLFor(tt.path, tt.queryParams); got != tt.want {
				t.Errorf("URLFor() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestServerConfiguration_URLForAPI(t *testing.T) {
	tests := []struct {
		name        string
		base        string
		path        string
		queryParams map[string]string
		want        string
	}{
		{"Root, no params ", "http://ace.of.base:1234", "", nil, "http://ace.of.base:1234/api/"},
		{"Root with params", "http://basics/", "", map[string]string{"foo": "bar"}, "http://basics/api/?foo=bar"},
		{"Path, no params ", "https://microsoft.qq:14/", "user/must/suffer", nil, "https://microsoft.qq:14/api/user/must/suffer"},
		{"Path with params", "https://yellow/submarine", "strawberry/fields", map[string]string{"baz": "   "}, "https://yellow/submarine/api/strawberry/fields?baz=+++"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := ServerConfiguration{parsedBaseURL: mustParseURL(tt.base)}
			if got := sc.URLForAPI(tt.path, tt.queryParams); got != tt.want {
				t.Errorf("URLForAPI() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestIsXSRFSafe(t *testing.T) {
	base := "http://foo.bar"
	tests := []struct {
		reqMethod string
		reqPath   string
		want      bool
	}{
		// Static resources are not exempt: safe methods are allowed by the cross-origin protection itself
		{"GET", "/comentario.js", false},
		{"GET", "/cc/comentario.js", false},
		{"GET", "/cc/site.webmanifest", false},
		{"GET", "/cc/favicon.ico", false},
		{"POST", "/cc/comentario.js", false},
		// Unknown paths
		{"GET", "/baz", false},
		{"GET", "/cc/baz", false},
		// XSRF-safe paths, not under base URL
		{"GET", "/api/embed/", false},
		{"POST", "/api/embed/", false},
		{"POST", "/api/oauth/apple/callback", false},
		// XSRF-safe paths, under base URL
		{"GET", "/cc/api/embed/", true},
		{"POST", "/cc/api/embed/", true},
		{"PUT", "/cc/api/embed/foo/42", true},
		{"POST", "/cc/api/oauth/apple/callback", true},
		// Paths only sharing a prefix with a safe one
		{"POST", "/cc/api/embedded", false},
		{"POST", "/cc/api/oauth/apple/token", false},
	}
	ServerConfig = &ServerConfiguration{parsedBaseURL: mustParseURL(base + "/cc")}
	for _, tt := range tests {
		t.Run(fmt.Sprintf("%s %s", tt.reqMethod, tt.reqPath), func(t *testing.T) {
			r := &http.Request{Method: tt.reqMethod, URL: mustParseURL(base + tt.reqPath)}
			if got := IsXSRFSafe(r); got != tt.want {
				t.Errorf("IsXSRFSafe() = %v, want %v", got, tt.want)
			}
		})
	}
}

type stubMailer struct{}

func (m *stubMailer) Operational() bool                                            { return false }
func (m *stubMailer) Mail(string, string, string, string, map[string][]byte) error { return nil }

func Test_configureMailer(t *testing.T) {
	tests := []struct {
		name         string
		cfg          *SMTPServerConfig
		wantMailerOp bool
	}{
		{"no SMTP config", &SMTPServerConfig{}, false},
		{"complete SMTP ", &SMTPServerConfig{Host: "mail.host.com", Port: 587, User: "username", Pass: "password", Encryption: SMTPEncryptionDefault}, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Init configs
			util.TheMailer = &stubMailer{}
			SecretsConfig.SMTPServer = *tt.cfg
			configureMailer()
			if mo := util.TheMailer.Operational(); mo != tt.wantMailerOp {
				t.Errorf("TheMailer.Operational = %v, wanted %v", mo, tt.wantMailerOp)
			}
		})
	}
}

func TestServerConfiguration_validateInstanceMark(t *testing.T) {
	tests := []struct {
		name      string
		label     string
		colour    string
		wantLabel string
		wantErr   bool
	}{
		{name: "nothing set"},
		{name: "label and colour       ", label: "edge", colour: "amber", wantLabel: "edge"},
		{name: "label gets trimmed     ", label: "  edge ", wantLabel: "edge"},
		{name: "label of max length    ", label: "0123456789abcdef", wantLabel: "0123456789abcdef"},
		{name: "length is in characters", label: "ГГГГГГГГГГГГГГГГ", wantLabel: "ГГГГГГГГГГГГГГГГ"},
		{name: "label too long         ", label: "0123456789abcdefg", wantErr: true},
		{name: "unknown colour         ", colour: "mauve", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := ServerConfiguration{InstanceLabel: tt.label, InstanceColour: tt.colour}
			err := sc.validateInstanceMark()
			if (err != nil) != tt.wantErr {
				t.Errorf("validateInstanceMark() error = %v, wantErr %v", err, tt.wantErr)
			}
			if !tt.wantErr && sc.InstanceLabel != tt.wantLabel {
				t.Errorf("validateInstanceMark() InstanceLabel = %q, want %q", sc.InstanceLabel, tt.wantLabel)
			}
		})
	}
}

func TestServerConfiguration_validateListener(t *testing.T) {
	longPath := "/tmp/" + strings.Repeat("x", maxSocketPathLen)
	tests := []struct {
		name        string
		scheme      string
		socketPath  string
		socketPerms string
		wantErr     bool
		wantMode    os.FileMode
	}{
		{"no scheme           ", "", "", "", true, 0},
		{"unknown scheme      ", "ftp", "", "", true, 0},
		{"http                ", SchemeHTTP, "", "", false, 0},
		{"https               ", SchemeHTTPS, "", "", false, 0},
		{"unix, no path       ", SchemeUnix, "", "0660", true, 0},
		{"unix, path too long ", SchemeUnix, longPath, "0660", true, 0},
		{"unix, bad perms     ", SchemeUnix, "/run/c.sock", "rw-rw----", true, 0},
		{"unix, perms too wide", SchemeUnix, "/run/c.sock", "07777", true, 0},
		{"unix, default perms ", SchemeUnix, "/run/c.sock", "0660", false, 0o660},
		{"unix, perms w/o zero", SchemeUnix, "/run/c.sock", "666", false, 0o666},
		{"unix, restricted    ", SchemeUnix, "/run/c.sock", "0600", false, 0o600},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := ServerConfiguration{Scheme: tt.scheme, SocketPath: tt.socketPath, SocketPerms: tt.socketPerms}
			err := sc.validateListener()
			if (err != nil) != tt.wantErr {
				t.Errorf("validateListener() error = %v, wantErr %v", err, tt.wantErr)
			} else if err == nil {
				if sc.socketMode != tt.wantMode {
					t.Errorf("validateListener() socketMode = %#o, want %#o", sc.socketMode, tt.wantMode)
				}
				if want := tt.scheme == SchemeHTTPS; sc.TLS.required != want {
					t.Errorf("validateListener() TLS.required = %v, want %v", sc.TLS.required, want)
				}
			}
		})
	}
}

func TestTLSConfiguration_Validate(t *testing.T) {
	// Create a certificate and a key file to refer to
	dir := t.TempDir()
	cert := flags.Filename(dir + "/cert.pem")
	key := flags.Filename(dir + "/key.pem")
	for _, fn := range []flags.Filename{cert, key} {
		if err := os.WriteFile(string(fn), []byte("dummy"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	missing := flags.Filename(dir + "/nonexistent.pem")

	tests := []struct {
		name     string
		required bool
		cert     flags.Filename
		key      flags.Filename
		ca       flags.Filename
		wantErr  bool
	}{
		{"not required, nothing set", false, "", "", "", false},
		{"required, nothing set    ", true, "", "", "", true},
		{"cert without key         ", false, cert, "", "", true},
		{"key without cert         ", false, "", key, "", true},
		{"cert and key             ", false, cert, key, "", false},
		{"required, cert and key   ", true, cert, key, "", false},
		{"cert and key, and CA     ", false, cert, key, cert, false},
		{"nonexistent cert and key ", false, missing, missing, "", true},
		{"nonexistent CA           ", false, cert, key, missing, true},
		{"cert is a directory      ", false, flags.Filename(dir), flags.Filename(dir), "", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := TLSConfiguration{required: tt.required, Certificate: tt.cert, CertificateKey: tt.key, CACertificate: tt.ca}
			if err := c.Validate(); (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
