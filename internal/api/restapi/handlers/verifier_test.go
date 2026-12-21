package handlers

import (
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/markbates/goth"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
	"golang.org/x/oauth2"
)

//----------------------------------------------------------------------------------------------------------------------
// Test doubles
//----------------------------------------------------------------------------------------------------------------------

// errDB is a generic, non-displayable database error
var errDB = errors.New("database is on fire")

// mockDomainConfigService is a svc.DomainConfigService stub that only implements the methods used by the verifier
type mockDomainConfigService struct {
	svc.DomainConfigService
	item      *data.DynConfigItem              // Item to return from Get()
	getErr    error                            // Error to return from Get()
	strings   map[data.DynConfigItemKey]string // Values to return from GetString()
	bools     map[data.DynConfigItemKey]bool   // Values to return from GetBool()
	validErrs map[string]error                 // Errors to return from ValidateKeyValue(), by key
	validated []string                         // Keys ValidateKeyValue() has been called with, in order
}

func (m *mockDomainConfigService) Get(*uuid.UUID, data.DynConfigItemKey) (*data.DynConfigItem, error) {
	return m.item, m.getErr
}

func (m *mockDomainConfigService) GetBool(_ *uuid.UUID, key data.DynConfigItemKey) bool {
	return m.bools[key]
}

func (m *mockDomainConfigService) GetString(_ *uuid.UUID, key data.DynConfigItemKey) string {
	return m.strings[key]
}

func (m *mockDomainConfigService) ValidateKeyValue(key, _ string) error {
	m.validated = append(m.validated, key)
	return m.validErrs[key]
}

// mockDynConfigService is a svc.DynConfigService stub that only implements the methods used by the verifier
type mockDynConfigService struct {
	svc.DynConfigService
	item    *data.DynConfigItem              // Item to return from Get()
	getErr  error                            // Error to return from Get()
	bools   map[data.DynConfigItemKey]bool   // Values to return from GetBool()
	strings map[data.DynConfigItemKey]string // Values to return from GetString()
}

func (m *mockDynConfigService) Get(data.DynConfigItemKey) (*data.DynConfigItem, error) {
	return m.item, m.getErr
}

func (m *mockDynConfigService) GetBool(key data.DynConfigItemKey) bool {
	return m.bools[key]
}

func (m *mockDynConfigService) GetString(key data.DynConfigItemKey) string {
	return m.strings[key]
}

// mockDomainService is a svc.DomainService stub that only implements the methods used by the verifier
type mockDomainService struct {
	svc.DomainService
	domain    *data.Domain // Domain to return from FindByHost()
	findErr   error        // Error to return from FindByHost()
	count     int          // Value to return from CountForUser()
	countErr  error        // Error to return from CountForUser()
	countCall int          // Number of times CountForUser() has been called
}

func (m *mockDomainService) CountForUser(*uuid.UUID, bool, bool) (int, error) {
	m.countCall++
	return m.count, m.countErr
}

func (m *mockDomainService) FindByHost(string) (*data.Domain, error) {
	return m.domain, m.findErr
}

// mockPageService is a svc.PageService stub that only implements the methods used by the verifier
type mockPageService struct {
	svc.PageService
	page     *data.DomainPage // Page to return from FindByDomainPath()
	findErr  error            // Error to return from FindByDomainPath()
	findPath string           // Path FindByDomainPath() has been called with
}

func (m *mockPageService) FindByDomainPath(_ *uuid.UUID, path string) (*data.DomainPage, error) {
	m.findPath = path
	return m.page, m.findErr
}

// mockUserService is a svc.UserService stub that only implements the methods used by the verifier
type mockUserService struct {
	svc.UserService
	user    *data.User // User to return from FindUserByEmail()
	findErr error      // Error to return from FindUserByEmail()
}

func (m *mockUserService) FindUserByEmail(string) (*data.User, error) {
	return m.user, m.findErr
}

// mockServiceManager is a svc.ServiceManager stub that only implements the methods used by the verifier. Any service
// left nil is never expected to be requested by the code under test
type mockServiceManager struct {
	svc.ServiceManager
	domainConfig *mockDomainConfigService
	domainExtReg svc.DomainExtensionRegistry
	dynConfig    *mockDynConfigService
	domain       *mockDomainService
	i18n         svc.I18nService
	page         *mockPageService
	user         *mockUserService
}

func (m *mockServiceManager) DomainConfigService(*persistence.DatabaseTx) svc.DomainConfigService {
	return m.domainConfig
}

func (m *mockServiceManager) DomainExtensionRegistry() svc.DomainExtensionRegistry {
	return m.domainExtReg
}

func (m *mockServiceManager) DomainService(*persistence.DatabaseTx) svc.DomainService {
	return m.domain
}

func (m *mockServiceManager) DynConfigService() svc.DynConfigService {
	return m.dynConfig
}

func (m *mockServiceManager) I18nService() svc.I18nService {
	return m.i18n
}

func (m *mockServiceManager) PageService(*persistence.DatabaseTx) svc.PageService {
	return m.page
}

func (m *mockServiceManager) UserService(*persistence.DatabaseTx) svc.UserService {
	return m.user
}

// mockGothProvider is a goth.Provider stub that does nothing but carry a name
type mockGothProvider struct {
	name string
}

func (m *mockGothProvider) Name() string                                  { return m.name }
func (m *mockGothProvider) SetName(name string)                           { m.name = name }
func (m *mockGothProvider) BeginAuth(string) (goth.Session, error)        { return nil, nil }
func (m *mockGothProvider) UnmarshalSession(string) (goth.Session, error) { return nil, nil }
func (m *mockGothProvider) FetchUser(goth.Session) (goth.User, error)     { return goth.User{}, nil }
func (m *mockGothProvider) Debug(bool)                                    {}
func (m *mockGothProvider) RefreshToken(string) (*oauth2.Token, error)    { return nil, nil }
func (m *mockGothProvider) RefreshTokenAvailable() bool                   { return false }

//----------------------------------------------------------------------------------------------------------------------
// Test helpers
//----------------------------------------------------------------------------------------------------------------------

// setupServices replaces the global service manager with the given stub, restoring the original manager once the test
// is finished
func setupServices(t *testing.T, m svc.ServiceManager) {
	t.Helper()
	orig := svc.Services
	t.Cleanup(func() { svc.Services = orig })
	svc.Services = m
}

// setupE2eMode replaces the global server configuration with one having the given value of the e2e flag, restoring the
// original config once the test is finished
func setupE2eMode(t *testing.T, e2e bool) {
	t.Helper()
	orig := config.ServerConfig
	t.Cleanup(func() { config.ServerConfig = orig })
	config.ServerConfig = &config.ServerConfiguration{Dev: config.DevConfiguration{E2e: e2e}}
}

// setupGothProviders makes the goth providers with the given names the only configured ones, restoring the original
// providers once the test is finished
func setupGothProviders(t *testing.T, names ...string) {
	t.Helper()
	orig := goth.GetProviders()
	t.Cleanup(func() {
		goth.ClearProviders()
		for _, p := range orig {
			goth.UseProviders(p)
		}
	})

	goth.ClearProviders()
	for _, name := range names {
		goth.UseProviders(&mockGothProvider{name: name})
	}
}

// checkError verifies the returned error matches the expected one: both must be nil, or both must have the same ID and
// HTTP status. The details are only compared when wantDetails isn't empty
func checkError(t *testing.T, got, want *exmodels.Error, wantDetails string) {
	t.Helper()
	switch {
	case want == nil && got != nil:
		t.Errorf("got error %#v, want none", got)
	case want != nil && got == nil:
		t.Errorf("got no error, want %q", want.ID)
	case want != nil && (got.ID != want.ID || got.Status != want.Status):
		t.Errorf("got error {ID: %q, Status: %d}, want {ID: %q, Status: %d}", got.ID, got.Status, want.ID, want.Status)
	case wantDetails != "" && got != nil && got.Details != wantDetails:
		t.Errorf("got error details %q, want %q", got.Details, wantDetails)
	}
}

// makeComment returns a new comment created by the given user (nil meaning an anonymous one)
func makeComment(userID *uuid.UUID) *data.Comment {
	c := &data.Comment{ID: uuid.New()}
	if userID != nil {
		c.UserCreated = uuid.NullUUID{UUID: *userID, Valid: true}
	}
	return c
}

//----------------------------------------------------------------------------------------------------------------------
// Tests
//----------------------------------------------------------------------------------------------------------------------

func TestVerifier_AbsoluteURL(t *testing.T) {
	tests := []struct {
		name        string
		s           string
		allowHTTP   bool
		want        *exmodels.Error
		wantDetails string
	}{
		{"https, http off   ", "https://example.org/path", false, nil, ""},
		{"https, http on    ", "https://example.org/path", true, nil, ""},
		{"http, http on     ", "http://example.org/path", true, nil, ""},
		{"http, http off    ", "http://example.org/path", false, exmodels.ErrorInvalidURL, `invalid URL scheme: "http"`},
		{"empty             ", "", true, exmodels.ErrorInvalidURL, "no URL provided"},
		{"too long          ", "https://example.org/" + strings.Repeat("a", util.MaxURLLength), true, exmodels.ErrorInvalidURL, ""},
		{"no scheme         ", "example.org/path", true, exmodels.ErrorInvalidURL, ""},
		{"no host           ", "https:///path", true, exmodels.ErrorInvalidURL, `invalid URL host: ""`},
		{"unsupported scheme", "ftp://example.org/", true, exmodels.ErrorInvalidURL, `invalid URL scheme: "ftp"`},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.AbsoluteURL(tt.s, tt.allowHTTP), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_DomainConfigItems(t *testing.T) {
	item := func(key string) *models.DynamicConfigItem {
		return &models.DynamicConfigItem{Key: new(key), Value: new("whatever")}
	}
	tests := []struct {
		name          string
		items         []*models.DynamicConfigItem
		validErrs     map[string]error
		want          *exmodels.Error
		wantDetails   string
		wantValidated []string
	}{
		{
			name:  "no items",
			items: nil,
		},
		{
			name:          "all items valid",
			items:         []*models.DynamicConfigItem{item("a"), item("b"), item("c")},
			wantValidated: []string{"a", "b", "c"},
		},
		{
			name:          "second item invalid",
			items:         []*models.DynamicConfigItem{item("a"), item("b"), item("c")},
			validErrs:     map[string]error{"b": errors.New("bad value")},
			want:          exmodels.ErrorInvalidPropertyValue,
			wantDetails:   "bad value",
			wantValidated: []string{"a", "b"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dc := &mockDomainConfigService{validErrs: tt.validErrs}
			setupServices(t, &mockServiceManager{domainConfig: dc})

			checkError(t, Verifier.DomainConfigItems(tt.items), tt.want, tt.wantDetails)
			if got := strings.Join(dc.validated, ","); got != strings.Join(tt.wantValidated, ",") {
				t.Errorf("validated keys = %v, want %v", dc.validated, tt.wantValidated)
			}
		})
	}
}

func TestVerifier_DomainHostCanBeAdded(t *testing.T) {
	tests := []struct {
		name        string
		host        string
		findErr     error
		want        *exmodels.Error
		wantDetails string
	}{
		{"invalid host       ", "not a host", svc.ErrNotFound, exmodels.ErrorInvalidPropertyValue, "not a host"},
		{"host is free       ", "example.org", svc.ErrNotFound, nil, ""},
		{"host with port free", "example.org:8080", svc.ErrNotFound, nil, ""},
		{"host taken         ", "example.org", nil, exmodels.ErrorHostAlreadyExists, ""},
		{"database error     ", "example.org", errDB, exmodels.ErrorUnknown, ""},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{domain: &mockDomainService{domain: &data.Domain{}, findErr: tt.findErr}})
			checkError(t, Verifier.DomainHostCanBeAdded(tt.host), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_DomainName(t *testing.T) {
	tests := []struct {
		name        string
		value       string
		want        *exmodels.Error
		wantDetails string
	}{
		{"valid ", "My blog", nil, ""},
		{"padded", " My blog ", nil, ""},
		{"empty ", "", exmodels.ErrorInvalidPropertyValue, "name must not be blank"},
		{"blank ", " \t ", exmodels.ErrorInvalidPropertyValue, "name must not be blank"},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.DomainName(tt.value), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_DomainOrigin(t *testing.T) {
	tests := []struct {
		name        string
		allowed     string // Value of the "embed.origins.allowed" domain config item
		origin      string // Value of the Origin header; not sent if empty
		want        *exmodels.Error
		wantDetails string
	}{
		{"any origin, no header       ", "*", "", nil, ""},
		{"any origin, foreign host    ", "*", "https://evil.example.com", nil, ""},
		{"any origin, among others    ", "foo.example.com, *", "https://evil.example.com", nil, ""},
		{"domain host, matching       ", "$", "https://example.org", nil, ""},
		{"domain host, matching http  ", "$", "http://example.org", nil, ""},
		{"domain host, other host     ", "$", "https://other.example.org", exmodels.ErrorDomainVerification, `failed check for origin host "other.example.org"`},
		{"domain host, no header      ", "$", "", exmodels.ErrorDomainVerification, "missing Origin header"},
		{"null, no header             ", "null", "", nil, ""},
		{"null, null header           ", "null", "null", nil, ""},
		{"null, real origin           ", "null", "https://example.org", exmodels.ErrorDomainVerification, `failed check for origin host "example.org"`},
		{"explicit host, matching     ", " foo.example.com , bar.example.com ", "https://bar.example.com", nil, ""},
		{"explicit host, with port    ", "foo.example.com:3000", "http://foo.example.com:3000", nil, ""},
		{"explicit host, port mismatch", "foo.example.com", "http://foo.example.com:3000", exmodels.ErrorDomainVerification, `failed check for origin host "foo.example.com:3000"`},
		{"explicit host, no header    ", "foo.example.com", "", exmodels.ErrorDomainVerification, "missing Origin header"},
		{"nothing allowed, no header  ", "", "", exmodels.ErrorDomainVerification, "missing Origin header"},
		{"nothing allowed, header     ", "", "https://example.org", exmodels.ErrorDomainVerification, `failed check for origin host "example.org"`},
		{"unparseable header          ", "*", "https://exa\x7fmple.org", exmodels.ErrorDomainVerification, `invalid Origin header value: "https://exa\x7fmple.org"`},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{domainConfig: &mockDomainConfigService{
				strings: map[data.DynConfigItemKey]string{data.DomainConfigKeyEmbedOriginsAllowed: tt.allowed},
			}})

			req := httptest.NewRequest(http.MethodGet, "/api/embed/comments", nil)
			if tt.origin != "" {
				req.Header.Set("Origin", tt.origin)
			}
			checkError(t, Verifier.DomainOrigin(&data.Domain{ID: uuid.New(), Host: "example.org"}, req), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_DomainPageCanUpdatePathTo(t *testing.T) {
	tests := []struct {
		name     string
		newPath  string
		findErr  error
		want     *exmodels.Error
		wantFind bool // Whether an existing page lookup is expected
	}{
		{"path not changing", "/path", nil, nil, false},
		{"new path is free ", "/other", svc.ErrNotFound, nil, true},
		{"new path is taken", "/other", nil, exmodels.ErrorPagePathAlreadyExists, true},
		{"database error   ", "/other", errDB, exmodels.ErrorUnknown, true},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			ps := &mockPageService{page: &data.DomainPage{}, findErr: tt.findErr}
			setupServices(t, &mockServiceManager{page: ps})

			page := &data.DomainPage{ID: uuid.New(), DomainID: uuid.New(), Path: "/path"}
			checkError(t, Verifier.DomainPageCanUpdatePathTo(page, tt.newPath), tt.want, "")
			if want := ""; !tt.wantFind && ps.findPath != want {
				t.Errorf("page lookup with path %q, want none", ps.findPath)
			} else if tt.wantFind && ps.findPath != tt.newPath {
				t.Errorf("page lookup with path %q, want %q", ps.findPath, tt.newPath)
			}
		})
	}
}

func TestVerifier_DomainSSOConfig(t *testing.T) {
	// A correctly encoded, 32-byte SSO secret
	const goodSecret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

	tests := []struct {
		name        string
		domain      *data.Domain
		e2e         bool
		want        *exmodels.Error
		wantDetails string
	}{
		{
			name:        "no domain",
			domain:      nil,
			want:        exmodels.ErrorMissingPropertyValue,
			wantDetails: "domain",
		},
		{
			name:        "SSO disabled",
			domain:      &data.Domain{SSOURL: "https://sso.example.org/", SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: "SSO isn't enabled",
		},
		{
			name:        "no SSO URL",
			domain:      &data.Domain{AuthSSO: true, SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: "SSO URL is missing",
		},
		{
			name:        "invalid SSO URL",
			domain:      &data.Domain{AuthSSO: true, SSOURL: "sso.example.org", SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: `invalid URL scheme: ""`,
		},
		{
			name:        "insecure SSO URL",
			domain:      &data.Domain{AuthSSO: true, SSOURL: "http://sso.example.org/", SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: `invalid URL scheme: "http"`,
		},
		{
			name:   "insecure SSO URL in e2e mode",
			domain: &data.Domain{AuthSSO: true, SSOURL: "http://sso.example.org/", SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
			e2e:    true,
		},
		{
			name:        "malformed SSO secret",
			domain:      &data.Domain{AuthSSO: true, SSOURL: "https://sso.example.org/", SSOSecret: sql.NullString{String: "not-a-hex-string", Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: "SSO secret is invalid",
		},
		{
			name:        "SSO secret of a wrong length",
			domain:      &data.Domain{AuthSSO: true, SSOURL: "https://sso.example.org/", SSOSecret: sql.NullString{String: "abcdef", Valid: true}},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: "SSO secret is invalid",
		},
		{
			name:        "no SSO secret",
			domain:      &data.Domain{AuthSSO: true, SSOURL: "https://sso.example.org/"},
			want:        exmodels.ErrorSSOMisconfigured,
			wantDetails: "SSO secret isn't configured",
		},
		{
			name:   "properly configured",
			domain: &data.Domain{AuthSSO: true, SSOURL: "https://sso.example.org/path", SSOSecret: sql.NullString{String: goodSecret, Valid: true}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			setupE2eMode(t, tt.e2e)
			checkError(t, Verifier.DomainSSOConfig(tt.domain), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_FederatedIdProvider(t *testing.T) {
	tests := []struct {
		name        string
		id          models.FederatedIdpID
		want        *exmodels.Error
		wantDetails string
	}{
		{"unknown provider     ", "whatever", exmodels.ErrorIdPUnknown, "whatever"},
		{"unconfigured provider", "gitlab", exmodels.ErrorIdPUnconfigured, "gitlab"},
		{"configured provider  ", "github", nil, ""},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupGothProviders(t, "github")

			p, errm := Verifier.FederatedIdProvider(tt.id)
			checkError(t, errm, tt.want, tt.wantDetails)
			if tt.want == nil && p == nil {
				t.Error("got no provider, want one")
			} else if tt.want != nil && p != nil {
				t.Errorf("got provider %v, want none", p)
			}
		})
	}
}

func TestVerifier_FederatedIdProviders(t *testing.T) {
	tests := []struct {
		name        string
		ids         []models.FederatedIdpID
		want        *exmodels.Error
		wantDetails string
	}{
		{"no providers       ", nil, nil, ""},
		{"all configured     ", []models.FederatedIdpID{"github", "google"}, nil, ""},
		{"one unconfigured   ", []models.FederatedIdpID{"github", "gitlab", "google"}, exmodels.ErrorIdPUnconfigured, "gitlab"},
		{"one unknown        ", []models.FederatedIdpID{"github", "bogus"}, exmodels.ErrorIdPUnknown, "bogus"},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupGothProviders(t, "github", "google")
			checkError(t, Verifier.FederatedIdProviders(tt.ids), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_IsAnotherUser(t *testing.T) {
	id1, id2 := uuid.New(), uuid.New()
	tests := []struct {
		name string
		a, b *uuid.UUID
		want *exmodels.Error
	}{
		{"another user", &id1, &id2, nil},
		{"same user   ", &id1, &id1, exmodels.ErrorSelfOperation},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.IsAnotherUser(tt.a, tt.b), tt.want, "")
		})
	}
}

func TestVerifier_LocalSignupEnabled(t *testing.T) {
	domainID := uuid.New()
	tests := []struct {
		name     string
		domainID *uuid.UUID
		value    string // Value of the config item to return
		getErr   error
		want     *exmodels.Error
	}{
		{"frontend, enabled ", nil, "true", nil, nil},
		{"frontend, disabled", nil, "false", nil, exmodels.ErrorSignupsForbidden},
		{"frontend, error   ", nil, "", errDB, exmodels.ErrorUnknown},
		{"embed, enabled    ", &domainID, "true", nil, nil},
		{"embed, disabled   ", &domainID, "false", nil, exmodels.ErrorSignupsForbidden},
		{"embed, error      ", &domainID, "", errDB, exmodels.ErrorUnknown},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			item := &data.DynConfigItem{Value: tt.value}
			setupServices(t, &mockServiceManager{
				dynConfig:    &mockDynConfigService{item: item, getErr: tt.getErr},
				domainConfig: &mockDomainConfigService{item: item, getErr: tt.getErr},
			})
			checkError(t, Verifier.LocalSignupEnabled(tt.domainID), tt.want, "")
		})
	}
}

func TestVerifier_UserCanAddDomain(t *testing.T) {
	tests := []struct {
		name          string
		superuser     bool
		newOwnersOK   bool
		count         int
		countErr      error
		want          *exmodels.Error
		wantCountCall bool // Whether the user's domain count is expected to be queried
	}{
		{"superuser              ", true, false, 0, nil, nil, false},
		{"new owners allowed     ", false, true, 0, nil, nil, false},
		{"existing owner         ", false, false, 3, nil, nil, true},
		{"not an owner yet       ", false, false, 0, nil, exmodels.ErrorNewOwnersForbidden, true},
		{"database error         ", false, false, 0, errDB, exmodels.ErrorUnknown, true},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			ds := &mockDomainService{count: tt.count, countErr: tt.countErr}
			setupServices(t, &mockServiceManager{
				domain: ds,
				dynConfig: &mockDynConfigService{
					bools: map[data.DynConfigItemKey]bool{data.ConfigKeyOperationNewOwnerEnabled: tt.newOwnersOK},
				},
			})

			checkError(t, Verifier.UserCanAddDomain(&data.User{ID: uuid.New(), IsSuperuser: tt.superuser}), tt.want, "")
			if want := 0; !tt.wantCountCall && ds.countCall != want {
				t.Errorf("CountForUser() called %d time(s), want none", ds.countCall)
			} else if tt.wantCountCall && ds.countCall != 1 {
				t.Errorf("CountForUser() called %d time(s), want 1", ds.countCall)
			}
		})
	}
}

func TestVerifier_UserCanChangeEmailTo(t *testing.T) {
	tests := []struct {
		name        string
		federated   bool
		newEmail    string
		findErr     error
		want        *exmodels.Error
		wantDetails string
	}{
		{"federated user     ", true, "new@example.org", svc.ErrNotFound, exmodels.ErrorNoLocalUser, ""},
		{"email not changing ", false, "user@example.org", errDB, nil, ""},
		{"invalid email      ", false, "not-an-email", svc.ErrNotFound, exmodels.ErrorInvalidPropertyValue, "email"},
		{"email available    ", false, "new@example.org", svc.ErrNotFound, nil, ""},
		{"email taken        ", false, "new@example.org", nil, exmodels.ErrorEmailAlreadyExists, ""},
		{"database error     ", false, "new@example.org", errDB, exmodels.ErrorUnknown, ""},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{user: &mockUserService{user: &data.User{}, findErr: tt.findErr}})

			user := &data.User{ID: uuid.New(), Email: "user@example.org"}
			if tt.federated {
				user.FederatedIdP = sql.NullString{String: "github", Valid: true}
			}
			checkError(t, Verifier.UserCanChangeEmailTo(user, tt.newEmail), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_UserCanDeleteComment(t *testing.T) {
	authorID := uuid.New()
	tests := []struct {
		name         string
		superuser    bool
		domainUser   *data.DomainUser
		comment      *data.Comment
		modDeletion  bool
		authDeletion bool
		want         *exmodels.Error
	}{
		{"superuser, moderator deletion on ", true, nil, makeComment(nil), true, false, nil},
		{"superuser, moderator deletion off", true, nil, makeComment(nil), false, false, exmodels.ErrorNotAllowed},
		{"moderator, moderator deletion on ", false, &data.DomainUser{UserID: uuid.New(), IsModerator: true}, makeComment(nil), true, false, nil},
		{"owner, moderator deletion on     ", false, &data.DomainUser{UserID: uuid.New(), IsOwner: true}, makeComment(nil), true, false, nil},
		{"moderator, moderator deletion off", false, &data.DomainUser{UserID: uuid.New(), IsModerator: true}, makeComment(nil), false, true, exmodels.ErrorNotAllowed},
		{"author, author deletion on       ", false, &data.DomainUser{UserID: authorID}, makeComment(&authorID), false, true, nil},
		{"author, author deletion off      ", false, &data.DomainUser{UserID: authorID}, makeComment(&authorID), false, false, exmodels.ErrorNotAllowed},
		{"another user's comment           ", false, &data.DomainUser{UserID: uuid.New()}, makeComment(&authorID), false, true, exmodels.ErrorNotAllowed},
		{"anonymous comment, commenter     ", false, &data.DomainUser{UserID: authorID}, makeComment(nil), false, true, exmodels.ErrorNotAllowed},
		{"no domain user                   ", false, nil, makeComment(&authorID), false, true, exmodels.ErrorNotAllowed},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{domainConfig: &mockDomainConfigService{
				bools: map[data.DynConfigItemKey]bool{
					data.DomainConfigKeyCommentDeletionModerator: tt.modDeletion,
					data.DomainConfigKeyCommentDeletionAuthor:    tt.authDeletion,
				},
			}})

			domainID := uuid.New()
			user := &data.User{ID: uuid.New(), IsSuperuser: tt.superuser}
			checkError(t, Verifier.UserCanDeleteComment(&domainID, user, tt.domainUser, tt.comment), tt.want, "")
		})
	}
}

func TestVerifier_UserCanManageDomain(t *testing.T) {
	tests := []struct {
		name       string
		superuser  bool
		domainUser *data.DomainUser
		want       *exmodels.Error
	}{
		{"superuser     ", true, nil, nil},
		{"owner         ", false, &data.DomainUser{IsOwner: true}, nil},
		{"moderator     ", false, &data.DomainUser{IsModerator: true}, exmodels.ErrorNotDomainOwner},
		{"commenter     ", false, &data.DomainUser{IsCommenter: true}, exmodels.ErrorNotDomainOwner},
		{"no domain user", false, nil, exmodels.ErrorNotDomainOwner},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserCanManageDomain(&data.User{IsSuperuser: tt.superuser}, tt.domainUser), tt.want, "")
		})
	}
}

func TestVerifier_UserCanModerateDomain(t *testing.T) {
	tests := []struct {
		name       string
		superuser  bool
		domainUser *data.DomainUser
		want       *exmodels.Error
	}{
		{"superuser     ", true, nil, nil},
		{"owner         ", false, &data.DomainUser{IsOwner: true}, nil},
		{"moderator     ", false, &data.DomainUser{IsModerator: true}, nil},
		{"commenter     ", false, &data.DomainUser{IsCommenter: true}, exmodels.ErrorNotModerator},
		{"no domain user", false, nil, exmodels.ErrorNotModerator},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserCanModerateDomain(&data.User{IsSuperuser: tt.superuser}, tt.domainUser), tt.want, "")
		})
	}
}

func TestVerifier_UserCanSeeComment(t *testing.T) {
	userID := uuid.New()
	// comment returns a comment by the given author in the given state
	comment := func(authorID *uuid.UUID, pending, approved, deleted bool) *data.Comment {
		c := makeComment(authorID)
		c.IsPending, c.IsApproved, c.IsDeleted = pending, approved, deleted
		return c
	}
	otherID := uuid.New()
	tests := []struct {
		name       string
		superuser  bool
		domainUser *data.DomainUser
		comment    *data.Comment
		want       *exmodels.Error
	}{
		{"superuser, pending              ", true, nil, comment(&otherID, true, false, false), nil},
		{"superuser, rejected             ", true, nil, comment(&otherID, false, false, false), nil},
		{"owner, pending                  ", false, &data.DomainUser{UserID: userID, IsOwner: true}, comment(&otherID, true, false, false), nil},
		{"moderator, rejected             ", false, &data.DomainUser{UserID: userID, IsModerator: true}, comment(&otherID, false, false, false), nil},
		{"moderator, deleted              ", false, &data.DomainUser{UserID: userID, IsModerator: true}, comment(&otherID, false, true, true), nil},
		{"commenter, others' approved     ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&otherID, false, true, false), nil},
		{"commenter, others' deleted      ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&otherID, false, true, true), nil},
		{"commenter, anonymous approved   ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(nil, false, true, false), nil},
		{"commenter, others' pending      ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&otherID, true, false, false), exmodels.ErrorNotFound},
		{"commenter, others' rejected     ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&otherID, false, false, false), exmodels.ErrorNotFound},
		{"commenter, anonymous pending    ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(nil, true, false, false), exmodels.ErrorNotFound},
		{"commenter, own pending          ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&userID, true, false, false), nil},
		{"commenter, own rejected         ", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&userID, false, false, false), nil},
		{"commenter, own rejected, deleted", false, &data.DomainUser{UserID: userID, IsCommenter: true}, comment(&userID, false, false, true), nil},
		{"read-only, others' approved     ", false, &data.DomainUser{UserID: userID}, comment(&otherID, false, true, false), nil},
		{"no domain user, approved        ", false, nil, comment(&otherID, false, true, false), exmodels.ErrorNotFound},
		{"no domain user, pending         ", false, nil, comment(&otherID, true, false, false), exmodels.ErrorNotFound},
		{"no domain user, own approved    ", false, nil, comment(&userID, false, true, false), exmodels.ErrorNotFound},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			user := &data.User{ID: userID, IsSuperuser: tt.superuser}
			checkError(t, Verifier.UserCanSeeComment(user, tt.domainUser, tt.comment), tt.want, "")
		})
	}
}

func TestVerifier_UserCanSignupWithEmail(t *testing.T) {
	tests := []struct {
		name        string
		user        *data.User
		findErr     error
		want        *exmodels.Error
		wantDetails string
	}{
		{"email is free      ", nil, svc.ErrNotFound, nil, ""},
		{"database error     ", nil, errDB, exmodels.ErrorUnknown, ""},
		{"local account      ", &data.User{}, nil, exmodels.ErrorEmailAlreadyExists, ""},
		{"SSO account        ", &data.User{FederatedSSO: true}, nil, exmodels.ErrorLoginUsingSSO, ""},
		{"federated account  ", &data.User{FederatedIdP: sql.NullString{String: "github", Valid: true}}, nil, exmodels.ErrorLoginUsingIdP, "github"},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{user: &mockUserService{user: tt.user, findErr: tt.findErr}})
			checkError(t, Verifier.UserCanSignupWithEmail("user@example.org"), tt.want, tt.wantDetails)
		})
	}
}

func TestVerifier_UserCanUpdateComment(t *testing.T) {
	authorID := uuid.New()
	tests := []struct {
		name       string
		superuser  bool
		domainUser *data.DomainUser
		comment    *data.Comment
		modEditing bool
		autEditing bool
		want       *exmodels.Error
	}{
		{"superuser, moderator editing on ", true, nil, makeComment(nil), true, false, nil},
		{"superuser, moderator editing off", true, nil, makeComment(nil), false, false, exmodels.ErrorNotAllowed},
		{"moderator, moderator editing on ", false, &data.DomainUser{UserID: uuid.New(), IsModerator: true}, makeComment(nil), true, false, nil},
		{"owner, moderator editing on     ", false, &data.DomainUser{UserID: uuid.New(), IsOwner: true}, makeComment(nil), true, false, nil},
		{"moderator, moderator editing off", false, &data.DomainUser{UserID: uuid.New(), IsModerator: true}, makeComment(nil), false, true, exmodels.ErrorNotAllowed},
		{"author, author editing on       ", false, &data.DomainUser{UserID: authorID}, makeComment(&authorID), false, true, nil},
		{"author, author editing off      ", false, &data.DomainUser{UserID: authorID}, makeComment(&authorID), false, false, exmodels.ErrorNotAllowed},
		{"another user's comment          ", false, &data.DomainUser{UserID: uuid.New()}, makeComment(&authorID), false, true, exmodels.ErrorNotAllowed},
		{"anonymous comment, commenter    ", false, &data.DomainUser{UserID: authorID}, makeComment(nil), false, true, exmodels.ErrorNotAllowed},
		{"no domain user                  ", false, nil, makeComment(&authorID), false, true, exmodels.ErrorNotAllowed},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{domainConfig: &mockDomainConfigService{
				bools: map[data.DynConfigItemKey]bool{
					data.DomainConfigKeyCommentEditingModerator: tt.modEditing,
					data.DomainConfigKeyCommentEditingAuthor:    tt.autEditing,
				},
			}})

			domainID := uuid.New()
			user := &data.User{ID: uuid.New(), IsSuperuser: tt.superuser}
			checkError(t, Verifier.UserCanUpdateComment(&domainID, user, tt.domainUser, tt.comment), tt.want, "")
		})
	}
}

func TestVerifier_UserCurrentPassword(t *testing.T) {
	user := (&data.User{ID: uuid.New()}).WithPassword("Passw0rd!")

	t.Run("correct password", func(t *testing.T) {
		checkError(t, Verifier.UserCurrentPassword(user, "Passw0rd!"), nil, "")
	})

	t.Run("wrong password", func(t *testing.T) {
		// The verifier deliberately delays the response on a wrong password
		if testing.Short() {
			t.Skip("skipping the wrong-password delay in short mode")
		}
		start := time.Now()
		checkError(t, Verifier.UserCurrentPassword(user, "wrong"), exmodels.ErrorWrongCurPassword, "")
		if d := time.Since(start); d < util.WrongAuthDelayMax {
			t.Errorf("returned after %v, want a delay of at least %v", d, util.WrongAuthDelayMax)
		}
	})
}

func TestVerifier_UserIsAuthenticated(t *testing.T) {
	tests := []struct {
		name string
		user *data.User
		want *exmodels.Error
	}{
		{"authenticated user", &data.User{ID: uuid.New()}, nil},
		{"anonymous user    ", data.AnonymousUser, exmodels.ErrorUnauthenticated},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserIsAuthenticated(tt.user), tt.want, "")
		})
	}
}

func TestVerifier_UserIsLocal(t *testing.T) {
	tests := []struct {
		name string
		user *data.User
		want *exmodels.Error
	}{
		{"local user         ", &data.User{ID: uuid.New()}, nil},
		{"empty IdP          ", &data.User{ID: uuid.New(), FederatedIdP: sql.NullString{Valid: true}}, nil},
		{"federated user     ", &data.User{ID: uuid.New(), FederatedIdP: sql.NullString{String: "github", Valid: true}}, exmodels.ErrorNoLocalUser},
		{"SSO user           ", &data.User{ID: uuid.New(), FederatedSSO: true}, exmodels.ErrorNoLocalUser},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserIsLocal(tt.user), tt.want, "")
		})
	}
}

func TestVerifier_UserIsNotSystem(t *testing.T) {
	tests := []struct {
		name string
		user *data.User
		want *exmodels.Error
	}{
		{"regular user  ", &data.User{ID: uuid.New()}, nil},
		{"system account", &data.User{ID: uuid.New(), SystemAccount: true}, exmodels.ErrorImmutableAccount},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserIsNotSystem(tt.user), tt.want, "")
		})
	}
}

func TestVerifier_UserIsSuperuser(t *testing.T) {
	tests := []struct {
		name string
		user *data.User
		want *exmodels.Error
	}{
		{"superuser    ", &data.User{ID: uuid.New(), IsSuperuser: true}, nil},
		{"regular user ", &data.User{ID: uuid.New()}, exmodels.ErrorNoSuperuser},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			checkError(t, Verifier.UserIsSuperuser(tt.user), tt.want, "")
		})
	}
}

func Test_captchaErrorDetails(t *testing.T) {
	tests := []struct {
		name string
		p    *svc.CaptchaPolicy
		want string
	}{
		{"no site key", &svc.CaptchaPolicy{Provider: "pow"}, `{"provider":"pow"}`},
		{"site key   ", &svc.CaptchaPolicy{Provider: "turnstile", SiteKey: "0x4AA"}, `{"provider":"turnstile","siteKey":"0x4AA"}`},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			if got := captchaErrorDetails(tt.p); got != tt.want {
				t.Errorf("captchaErrorDetails() = %s, want %s", got, tt.want)
			}
		})
	}
}
