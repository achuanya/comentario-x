package config

import (
	"fmt"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/jessevdk/go-flags"
	"gitlab.com/comentario/comentario/internal/util"
	"gopkg.in/yaml.v3"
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

func TestInstanceConfiguration_Validate(t *testing.T) {
	tests := []struct {
		name            string
		label           string
		colour          string
		titlePrefix     *string
		wantLabel       string
		wantTitlePrefix *string
		wantErr         bool
	}{
		{name: "nothing set"},
		{name: "label and colour              ", label: "edge", colour: "amber", wantLabel: "edge"},
		{name: "label gets trimmed            ", label: "  edge ", wantLabel: "edge"},
		{name: "label of max length           ", label: "0123456789abcdef", wantLabel: "0123456789abcdef"},
		{name: "length is in characters       ", label: "ГГГГГГГГГГГГГГГГ", wantLabel: "ГГГГГГГГГГГГГГГГ"},
		{name: "label too long                ", label: "0123456789abcdefg", wantErr: true},
		{name: "unknown colour                ", colour: "mauve", wantErr: true},
		{name: "empty title prefix stays set  ", titlePrefix: new(""), wantTitlePrefix: new("")},
		{name: "title prefix gets trimmed     ", titlePrefix: new("  STAGING · "), wantTitlePrefix: new("STAGING ·")},
		{name: "blank title prefix gets empty ", titlePrefix: new("   "), wantTitlePrefix: new("")},
		{name: "title prefix of max length    ", titlePrefix: new(strings.Repeat("Г", 32)), wantTitlePrefix: new(strings.Repeat("Г", 32))},
		{name: "title prefix too long         ", titlePrefix: new(strings.Repeat("Г", 33)), wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := InstanceConfiguration{Label: tt.label, Colour: tt.colour, TitlePrefix: tt.titlePrefix}
			err := c.Validate()
			if (err != nil) != tt.wantErr {
				t.Errorf("Validate() error = %v, wantErr %v", err, tt.wantErr)
			}
			if tt.wantErr {
				return
			}
			if c.Label != tt.wantLabel {
				t.Errorf("Validate() Label = %q, want %q", c.Label, tt.wantLabel)
			}
			if !reflect.DeepEqual(c.TitlePrefix, tt.wantTitlePrefix) {
				t.Errorf("Validate() TitlePrefix = %s, want %s", strPtr(c.TitlePrefix), strPtr(tt.wantTitlePrefix))
			}
		})
	}
}

func TestInstanceConfiguration_EffectiveTitlePrefix(t *testing.T) {
	tests := []struct {
		name        string
		label       string
		titlePrefix *string
		want        string
	}{
		{name: "nothing set                ", want: ""},
		{name: "label only                 ", label: "edge", want: "[edge]"},
		{name: "title prefix only          ", titlePrefix: new("STAGING"), want: "STAGING"},
		{name: "title prefix overrides     ", label: "edge", titlePrefix: new("🧪 edge"), want: "🧪 edge"},
		{name: "empty title prefix removes ", label: "edge", titlePrefix: new(""), want: ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := InstanceConfiguration{Label: tt.label, TitlePrefix: tt.titlePrefix}
			if got := c.EffectiveTitlePrefix(); got != tt.want {
				t.Errorf("EffectiveTitlePrefix() = %q, want %q", got, tt.want)
			}
		})
	}
}

// TestInstanceConfiguration_TitlePrefixSources verifies every configuration source tells an unset title prefix from an
// empty one
func TestInstanceConfiguration_TitlePrefixSources(t *testing.T) {
	t.Run("command line and environment", func(t *testing.T) {
		tests := []struct {
			name string
			args []string
			env  *string
			want *string
		}{
			{name: "unset         "},
			{name: "empty option  ", args: []string{"--title-prefix="}, want: new("")},
			{name: "option        ", args: []string{"--title-prefix=STAGING"}, want: new("STAGING")},
			{name: "empty env var ", env: new(""), want: new("")},
			{name: "env var       ", env: new("STAGING"), want: new("STAGING")},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				if tt.env != nil {
					t.Setenv("TITLE_PREFIX", *tt.env)
				} else {
					// Make sure the variable isn't inherited from the environment
					t.Setenv("TITLE_PREFIX", "")
					_ = os.Unsetenv("TITLE_PREFIX")
				}
				var c InstanceConfiguration
				if _, err := flags.NewParser(&c, flags.None).ParseArgs(tt.args); err != nil {
					t.Fatalf("ParseArgs() error = %v", err)
				}
				if !reflect.DeepEqual(c.TitlePrefix, tt.want) {
					t.Errorf("TitlePrefix = %s, want %s", strPtr(c.TitlePrefix), strPtr(tt.want))
				}
			})
		}
	})

	t.Run("YAML", func(t *testing.T) {
		tests := []struct {
			name string
			yaml string
			want *string
		}{
			{name: "absent  ", yaml: "label: edge"},
			{name: "null    ", yaml: "titlePrefix:"},
			{name: "empty   ", yaml: `titlePrefix: ""`, want: new("")},
			{name: "non-empty", yaml: "titlePrefix: STAGING", want: new("STAGING")},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				var c InstanceConfiguration
				if err := yaml.Unmarshal([]byte(tt.yaml), &c); err != nil {
					t.Fatalf("Unmarshal() error = %v", err)
				}
				if !reflect.DeepEqual(c.TitlePrefix, tt.want) {
					t.Errorf("TitlePrefix = %s, want %s", strPtr(c.TitlePrefix), strPtr(tt.want))
				}

				// Writing the config out (--config-write-to) keeps an empty prefix, which isn't the same as no prefix
				out, err := yaml.Marshal(&c)
				if err != nil {
					t.Fatalf("Marshal() error = %v", err)
				}
				if got := strings.Contains(string(out), "titlePrefix"); got != (tt.want != nil) {
					t.Errorf("Marshal() = %q, titlePrefix present = %v, want %v", out, got, tt.want != nil)
				}
			})
		}
	})
}

// strPtr renders a string pointer for test messages
func strPtr(s *string) string {
	if s == nil {
		return "<nil>"
	}
	return fmt.Sprintf("%q", *s)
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
