package handlers

import (
	"errors"
	"iter"
	"maps"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"github.com/jessevdk/go-flags"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	iintf "gitlab.com/comentario/comentario/internal/intf"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"golang.org/x/text/language"
)

//----------------------------------------------------------------------------------------------------------------------
// Test doubles
//----------------------------------------------------------------------------------------------------------------------

// testBuildDate is the build date reported by mockVersionService
var testBuildDate = time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

// mockReleaseMetadata is an intf.ReleaseMetadata with fixed values
type mockReleaseMetadata struct{ name, version, pageURL string }

func (m *mockReleaseMetadata) Name() string    { return m.name }
func (m *mockReleaseMetadata) Version() string { return m.version }
func (m *mockReleaseMetadata) PageURL() string { return m.pageURL }

// mockVersionService is an intf.VersionService stub reporting fixed versions
type mockVersionService struct {
	iintf.VersionService
	latest     iintf.ReleaseMetadata // Value to return from LatestRelease()
	upgradable bool                  // Value to return from IsUpgradable()
}

func (m *mockVersionService) BuildDate() time.Time                 { return testBuildDate }
func (m *mockVersionService) CurrentVersion() string               { return "1.2.3" }
func (m *mockVersionService) DBVersion() string                    { return "DB 17" }
func (m *mockVersionService) IsUpgradable() bool                   { return m.upgradable }
func (m *mockVersionService) LatestRelease() iintf.ReleaseMetadata { return m.latest }

// mockPluginManager is a svc.PluginManager stub serving the given plugin configs, in no particular order
type mockPluginManager struct {
	svc.PluginManager
	cfgs map[string]*plugin.Config
}

func (m *mockPluginManager) PluginConfigs() iter.Seq2[string, *plugin.Config] {
	return maps.All(m.cfgs)
}

// mockAuditService is a svc.AuditService stub that records the detached events
type mockAuditService struct {
	svc.AuditService
	events   []*svc.AuditEvent
	outcomes []intf.AuditOutcome
}

func (m *mockAuditService) RecordDetached(_ *svc.AuditContext, e *svc.AuditEvent, outcome intf.AuditOutcome) error {
	m.events = append(m.events, e)
	m.outcomes = append(m.outcomes, outcome)
	return nil
}

// mockConfigDynConfigService is a svc.DynConfigService stub that only implements what the config handlers use
type mockConfigDynConfigService struct {
	svc.DynConfigService
	all        data.DynConfigMap                // Value to return from GetAll()
	getAllErr  error                            // Error to return from GetAll()
	resetErr   error                            // Error to return from Reset()
	updateErr  error                            // Error to return from Update()
	resetCalls int                              // Number of times Reset() has been called
	updated    map[data.DynConfigItemKey]string // Values Update() has been called with
}

func (m *mockConfigDynConfigService) GetAll() (data.DynConfigMap, error) { return m.all, m.getAllErr }

func (m *mockConfigDynConfigService) Reset() error {
	m.resetCalls++
	return m.resetErr
}

func (m *mockConfigDynConfigService) Update(_ *uuid.UUID, vals map[data.DynConfigItemKey]string) error {
	m.updated = vals
	return m.updateErr
}

// mockConfigI18nService is a svc.I18nService stub with English and German UI languages, of which only English is a
// frontend one. It "translates" plugin messages by prefixing their IDs with the language and plugin ID
type mockConfigI18nService struct {
	svc.I18nService
	userLang string // Value to return from GuessFrontendUserLanguage()
}

func (m *mockConfigI18nService) GuessFrontendUserLanguage(*http.Request) string { return m.userLang }
func (m *mockConfigI18nService) IsFrontendTag(t language.Tag) bool              { return t == language.English }
func (m *mockConfigI18nService) LangTags() []language.Tag {
	return []language.Tag{language.English, language.German}
}

func (m *mockConfigI18nService) TranslatePluginMsg(lang, pluginID string, msg *intf.Msg) string {
	if msg == nil {
		return ""
	}
	return lang + ":" + pluginID + ":" + msg.ID
}

// mockWebSocketsService is a svc.WebSocketsService stub with a fixed activity status
type mockWebSocketsService struct {
	svc.WebSocketsService
	active bool
}

func (m *mockWebSocketsService) Active() bool { return m.active }

// mockConfigServiceManager extends mockServiceManager with the services the config handlers use. Any service left nil
// is never expected to be requested by the code under test
type mockConfigServiceManager struct {
	*mockServiceManager
	audit     *mockAuditService
	captcha   *mockCaptchaService
	dynConfig *mockConfigDynConfigService
	plugins   *mockPluginManager
	version   *mockVersionService
	ws        *mockWebSocketsService
}

func (m *mockConfigServiceManager) AuditService(*persistence.DatabaseTx) svc.AuditService {
	return m.audit
}
func (m *mockConfigServiceManager) CaptchaService() svc.CaptchaService       { return m.captcha }
func (m *mockConfigServiceManager) DynConfigService() svc.DynConfigService   { return m.dynConfig }
func (m *mockConfigServiceManager) PluginManager() svc.PluginManager         { return m.plugins }
func (m *mockConfigServiceManager) VersionService() iintf.VersionService     { return m.version }
func (m *mockConfigServiceManager) WebSocketsService() svc.WebSocketsService { return m.ws }

// mockCaptchaService is a svc.CaptchaService stub serving a fixed Administration UI CAPTCHA, and accepting the given
// providers only
type mockCaptchaService struct {
	svc.CaptchaService
	info      *exmodels.CaptchaInfo // What Info returns
	infoErr   error                 // Error Info returns
	providers []string              // Providers ValidateInstanceProvider accepts, besides "none"
}

func (m *mockCaptchaService) Info(*data.Domain) (*exmodels.CaptchaInfo, error) {
	return m.info, m.infoErr
}

func (m *mockCaptchaService) ValidateInstanceProvider(id string) error {
	if id == data.CaptchaProviderNone || slices.Contains(m.providers, id) {
		return nil
	}
	return errors.New("unavailable")
}

//----------------------------------------------------------------------------------------------------------------------
// Test helpers
//----------------------------------------------------------------------------------------------------------------------

// asError returns the given responder as an error response, or nil if it's something else
func asError(r any) *exmodels.Error {
	if e, ok := r.(*exmodels.Error); ok {
		return e
	}
	return nil
}

// checkAudited verifies the given audit service has recorded exactly the events with the given actions, all of them
// successful
func checkAudited(t *testing.T, a *mockAuditService, wantActions ...string) {
	t.Helper()
	var got []string
	for i, e := range a.events {
		got = append(got, e.Action)
		if a.outcomes[i] != intf.AuditOutcomeSuccess {
			t.Errorf("event %q recorded with outcome %v, want success", e.Action, a.outcomes[i])
		}
	}
	if !reflect.DeepEqual(got, wantActions) {
		t.Errorf("audited actions = %v, want %v", got, wantActions)
	}
}

// superuser and regularUser are users with and without superuser privileges, respectively
var (
	superuser   = &data.User{ID: uuid.New(), IsSuperuser: true}
	regularUser = &data.User{ID: uuid.New()}
)

//----------------------------------------------------------------------------------------------------------------------
// Tests
//----------------------------------------------------------------------------------------------------------------------

func TestConfigDynamicReset(t *testing.T) {
	tests := []struct {
		name       string
		user       *data.User
		resetErr   error
		want       *exmodels.Error
		wantResets int
		wantAudit  []string
	}{
		{"non-superuser", regularUser, nil, exmodels.ErrorNoSuperuser, 0, nil},
		{"reset fails  ", superuser, errDB, exmodels.ErrorUnknown, 1, nil},
		{"succeeds     ", superuser, nil, nil, 1, []string{"config.dynamic.reset"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m := &mockConfigServiceManager{
				mockServiceManager: &mockServiceManager{},
				audit:              &mockAuditService{},
				dynConfig:          &mockConfigDynConfigService{resetErr: tt.resetErr},
			}
			setupServices(t, m)

			r := ConfigDynamicReset(api_general.ConfigDynamicResetParams{HTTPRequest: httptest.NewRequest("POST", "/", nil)}, tt.user)
			checkError(t, asError(r), tt.want, "")
			if _, ok := r.(*api_general.ConfigDynamicResetNoContent); tt.want == nil && !ok {
				t.Errorf("got response %T, want NoContent", r)
			}
			if m.dynConfig.resetCalls != tt.wantResets {
				t.Errorf("Reset() called %d times, want %d", m.dynConfig.resetCalls, tt.wantResets)
			}
			checkAudited(t, m.audit, tt.wantAudit...)
		})
	}
}

func TestConfigDynamicUpdate(t *testing.T) {
	const (
		keyA = data.ConfigKeyOperationNewOwnerEnabled
		keyB = data.DynConfigItemKey("b.item")
	)
	item := func(k data.DynConfigItemKey, v string) *models.DynamicConfigItem {
		return &models.DynamicConfigItem{Key: new(string(k)), Value: new(v)}
	}
	current := data.DynConfigMap{keyA: {Value: "false"}}

	tests := []struct {
		name        string
		user        *data.User
		body        []*models.DynamicConfigItem
		getAllErr   error
		updateErr   error
		want        *exmodels.Error
		wantUpdated map[data.DynConfigItemKey]string
		wantDetails data.AuditDetails
	}{
		{"non-superuser   ", regularUser, []*models.DynamicConfigItem{item(keyA, "true")}, nil, nil, exmodels.ErrorNoSuperuser, nil, nil},
		{"GetAll fails    ", superuser, []*models.DynamicConfigItem{item(keyA, "true")}, errDB, nil, exmodels.ErrorUnknown, nil, nil},
		{"update fails    ", superuser, []*models.DynamicConfigItem{item(keyA, "true")}, nil, errDB, exmodels.ErrorUnknown,
			map[data.DynConfigItemKey]string{keyA: "true"}, nil},
		{"nothing to save ", superuser, nil, nil, nil, nil, map[data.DynConfigItemKey]string{}, nil},
		{"known & new keys", superuser, []*models.DynamicConfigItem{item(keyB, "x"), item(keyA, "true")}, nil, nil, nil,
			map[data.DynConfigItemKey]string{keyA: "true", keyB: "x"},
			data.AuditChanges{}.Add(string(keyB), "", "x").Add(string(keyA), "false", "true").Details()},
		{"CAPTCHA unusable", superuser, []*models.DynamicConfigItem{item(keyA, "true"), item(data.ConfigKeyAuthCaptchaProvider, "turnstile")}, nil, nil,
			exmodels.ErrorInvalidPropertyValue, nil, nil},
		{"CAPTCHA usable  ", superuser, []*models.DynamicConfigItem{item(data.ConfigKeyAuthCaptchaProvider, "pow")}, nil, nil, nil,
			map[data.DynConfigItemKey]string{data.ConfigKeyAuthCaptchaProvider: "pow"},
			data.AuditChanges{}.Add(string(data.ConfigKeyAuthCaptchaProvider), "", "pow").Details()},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m := &mockConfigServiceManager{
				mockServiceManager: &mockServiceManager{},
				audit:              &mockAuditService{},
				captcha:            &mockCaptchaService{providers: []string{"pow"}},
				dynConfig:          &mockConfigDynConfigService{all: current, getAllErr: tt.getAllErr, updateErr: tt.updateErr},
			}
			setupServices(t, m)

			r := ConfigDynamicUpdate(
				api_general.ConfigDynamicUpdateParams{HTTPRequest: httptest.NewRequest("PUT", "/", nil), Body: tt.body},
				tt.user)
			checkError(t, asError(r), tt.want, "")
			if _, ok := r.(*api_general.ConfigDynamicUpdateNoContent); tt.want == nil && !ok {
				t.Errorf("got response %T, want NoContent", r)
			}
			if !reflect.DeepEqual(m.dynConfig.updated, tt.wantUpdated) {
				t.Errorf("Update() called with %v, want %v", m.dynConfig.updated, tt.wantUpdated)
			}

			// Only an actual change gets audited
			if tt.wantDetails == nil {
				checkAudited(t, m.audit)
				return
			}
			checkAudited(t, m.audit, "config.dynamic.update")
			if got := m.audit.events[0].Details; !reflect.DeepEqual(got, tt.wantDetails) {
				t.Errorf("audited details = %v, want %v", got, tt.wantDetails)
			}
		})
	}
}

// mockDomainExtensionRegistry is a svc.DomainExtensionRegistry stub serving the given extensions as available
type mockDomainExtensionRegistry struct {
	exts []*data.DomainExtension // Available extensions, in the order List() returns them
}

func (m *mockDomainExtensionRegistry) Find(id models.DomainExtensionID) *data.DomainExtension {
	for _, de := range m.exts {
		if de.ID == id {
			c := *de
			c.Config = de.DefaultConfig()
			return &c
		}
	}
	return nil
}

func (m *mockDomainExtensionRegistry) List() []*data.DomainExtension {
	res := make([]*data.DomainExtension, len(m.exts))
	for i, de := range m.exts {
		res[i] = m.Find(de.ID)
	}
	return res
}

func (m *mockDomainExtensionRegistry) Register(models.DomainExtensionID, bool) error {
	panic("not implemented")
}

func TestConfigExtensionsGet(t *testing.T) {
	param := data.DomainExtensionParam{Name: "a", Type: models.DomainExtensionParamTypeNumber, Default: "1", Min: new(0.0)}
	setupServices(t, &mockServiceManager{domainExtReg: &mockDomainExtensionRegistry{exts: []*data.DomainExtension{
		{ID: "alpha", Name: "Alpha", Kind: models.DomainExtensionKindCommentScanner, KeyRequired: true, KeyProvided: true, Params: []data.DomainExtensionParam{param}},
		{ID: "mid", Name: "Mid", Kind: models.DomainExtensionKindCaptcha},
		{ID: "zeta", Name: "Zeta", Kind: models.DomainExtensionKindCommentScanner, KeyRequired: true},
	}}})

	r, ok := ConfigExtensionsGet(api_general.ConfigExtensionsGetParams{}, regularUser).(*api_general.ConfigExtensionsGetOK)
	if !ok {
		t.Fatalf("got response %T, want OK", r)
	}

	// The available extensions are listed as the registry returns them, with their default config, kind and params, and
	// an extension only requires a key when none is provided globally
	want := []*models.DomainExtension{
		{
			ID: "alpha", Name: "Alpha", Kind: models.DomainExtensionKindCommentScanner, Exclusive: new(false), Config: "a=1",
			RequiresKey: new(false),
			Params:      []*models.DomainExtensionParam{{Name: new("a"), Type: models.DomainExtensionParamTypeNumber, Default: "1", Min: new(0.0)}},
		},
		{ID: "mid", Name: "Mid", Kind: models.DomainExtensionKindCaptcha, Exclusive: new(true), RequiresKey: new(false), Params: []*models.DomainExtensionParam{}},
		{ID: "zeta", Name: "Zeta", Kind: models.DomainExtensionKindCommentScanner, Exclusive: new(false), RequiresKey: new(true), Params: []*models.DomainExtensionParam{}},
	}
	if got := r.Payload.Extensions; !reflect.DeepEqual(got, want) {
		t.Errorf("extensions = %v, want %v", got, want)
	}
}

func TestConfigWebhookEventsGet(t *testing.T) {
	r, ok := ConfigWebhookEventsGet(api_general.ConfigWebhookEventsGetParams{}, regularUser).(*api_general.ConfigWebhookEventsGetOK)
	if !ok {
		t.Fatalf("got response %T, want OK", r)
	}

	// The registry is served as is: only subscribable event types, in the registry order
	var want []models.WebhookEventType
	for _, m := range data.SubscribableWebhookEventTypes() {
		want = append(want, models.WebhookEventType(m.ID))
	}
	var got []models.WebhookEventType
	for _, m := range r.Payload.EventTypes {
		got = append(got, m.ID)
	}
	if len(want) == 0 {
		t.Fatal("no subscribable event types registered")
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("event types = %v, want %v", got, want)
	}
}

func TestConfigGet(t *testing.T) {
	// Set up a valid server config, starting from the command-line defaults
	origCfg := config.ServerConfig
	t.Cleanup(func() { config.ServerConfig = origCfg })
	config.ServerConfig = &config.ServerConfiguration{}
	if _, err := flags.NewParser(config.ServerConfig, flags.None).ParseArgs(nil); err != nil {
		t.Fatalf("failed to apply config defaults: %v", err)
	}
	config.ServerConfig.BaseURL = "https://comments.example.com/"
	config.ServerConfig.BaseDocsURL = "https://docs.example.com/"
	config.ServerConfig.HomeContentURL = "https://docs.example.com/home/"
	config.ServerConfig.TermsOfServiceURL = ""
	config.ServerConfig.PrivacyPolicyURL = ""
	config.ServerConfig.CDNURL = ""
	config.ServerConfig.PluginPath = ""
	config.ServerConfig.Scheme = config.SchemeHTTP
	config.ServerConfig.StaticPath = t.TempDir()
	config.ServerConfig.MaxImportFileSize = 4096
	config.ServerConfig.Webhooks.Disable = false
	config.ServerConfig.Webhooks.AllowInsecure = false
	config.ServerConfig.Instance.Label = "Staging"
	config.ServerConfig.Instance.Colour = "amber"
	config.ServerConfig.Stats.DisablePageViews = true
	config.ServerConfig.Stats.MaxDays = 42
	config.ServerConfig.Webhooks.MaxPerDomain = 7
	if err := config.ServerConfig.Validate(); err != nil {
		t.Fatalf("Validate() failed: %v", err)
	}

	// Make GitHub and Google the only configured identity providers
	setupGothProviders(t, "github", "google")

	t.Run("dynamic config fails", func(t *testing.T) {
		setupServices(t, &mockConfigServiceManager{
			mockServiceManager: &mockServiceManager{i18n: &mockConfigI18nService{userLang: "en"}},
			dynConfig:          &mockConfigDynConfigService{getAllErr: errDB},
		})
		r := ConfigGet(api_general.ConfigGetParams{HTTPRequest: httptest.NewRequest("GET", "/", nil)})
		checkError(t, asError(r), exmodels.ErrorUnknown, "")
	})

	t.Run("CAPTCHA info fails", func(t *testing.T) {
		setupServices(t, &mockConfigServiceManager{
			mockServiceManager: &mockServiceManager{i18n: &mockConfigI18nService{userLang: "en"}},
			captcha:            &mockCaptchaService{infoErr: errDB},
			dynConfig:          &mockConfigDynConfigService{},
		})
		r := ConfigGet(api_general.ConfigGetParams{HTTPRequest: httptest.NewRequest("GET", "/", nil)})
		checkError(t, asError(r), exmodels.ErrorUnknown, "")
	})

	t.Run("succeeds", func(t *testing.T) {
		captcha := &exmodels.CaptchaInfo{Provider: "turnstile", SiteKey: "site", Actions: []string{"signup"}}
		setupServices(t, &mockConfigServiceManager{
			mockServiceManager: &mockServiceManager{i18n: &mockConfigI18nService{userLang: "en"}},
			captcha:            &mockCaptchaService{info: captcha},
			dynConfig:          &mockConfigDynConfigService{all: data.DynConfigMap{data.ConfigKeyOperationNewOwnerEnabled: {Value: "true"}}},
			plugins: &mockPluginManager{cfgs: map[string]*plugin.Config{
				"acme":  {Version: "1.0", Path: "acme"},
				"brand": {Version: "2.0", Path: "brand", UILogo: &plugin.UILogo{URL: "logo.svg"}},
			}},
			ws: &mockWebSocketsService{active: true},
		})
		r, ok := ConfigGet(api_general.ConfigGetParams{HTTPRequest: httptest.NewRequest("GET", "/", nil)}).(*api_general.ConfigGetOK)
		if !ok {
			t.Fatalf("got response %T, want OK", r)
		}
		sc := r.Payload.StaticConfig

		// Static config
		for _, c := range []struct {
			name      string
			got, want any
		}{
			{"BaseURL              ", sc.BaseURL, "https://comments.example.com/"},
			{"BaseDocsURL          ", sc.BaseDocsURL, "https://docs.example.com/"},
			{"HomeContentURL       ", sc.HomeContentURL, strfmt.URI("https://docs.example.com/home/")},
			{"TermsOfServiceURL    ", sc.TermsOfServiceURL, "https://docs.example.com/en/legal/tos/"},
			{"PrivacyPolicyURL     ", sc.PrivacyPolicyURL, "https://docs.example.com/en/legal/privacy/"},
			{"DefaultLangID        ", sc.DefaultLangID, "en"},
			{"InstanceLabel        ", sc.InstanceLabel, "Staging"},
			{"InstanceTitlePrefix  ", sc.InstanceTitlePrefix, "[Staging]"},
			{"InstanceColour       ", sc.InstanceColour, "amber"},
			{"LiveUpdateEnabled    ", sc.LiveUpdateEnabled, true},
			{"MaxImportFileSize    ", sc.MaxImportFileSize, uint64(4096)},
			{"PageViewStatsEnabled ", sc.PageViewStatsEnabled, false},
			{"PageViewStatsMaxDays ", sc.PageViewStatsMaxDays, uint64(42)},
			{"WebhooksEnabled      ", sc.WebhooksEnabled, true},
			{"WebhooksAllowInsecure", sc.WebhooksAllowInsecure, false},
			{"WebhooksMaxPerDomain ", sc.WebhooksMaxPerDomain, uint64(7)},
			{"Captcha              ", sc.Captcha, captcha},
		} {
			if !reflect.DeepEqual(c.got, c.want) {
				t.Errorf("%s = %#v, want %#v", c.name, c.got, c.want)
			}
		}
		if st := time.Time(sc.ServerTime); time.Since(st) > time.Minute || st.Location() != time.UTC {
			t.Errorf("ServerTime = %v, want current UTC time", st)
		}

		// Only configured identity providers are listed, by ID
		var idps []string
		for _, p := range sc.FederatedIdps {
			idps = append(idps, p.ID)
		}
		if want := []string{"github", "google"}; !reflect.DeepEqual(idps, want) {
			t.Errorf("FederatedIdps = %v, want %v", idps, want)
		}

		// UI languages
		wantLangs := []*models.UILanguage{
			{ID: "en", NameEnglish: "English", NameNative: "English", IsFrontendLanguage: true},
			{ID: "de", NameEnglish: "German", NameNative: "Deutsch", IsFrontendLanguage: false},
		}
		if !reflect.DeepEqual(sc.UILanguages, wantLangs) {
			t.Errorf("UILanguages = %v, want %v", sc.UILanguages, wantLangs)
		}

		// Versions aren't disclosed in the instance config
		if v := reflect.ValueOf(*sc); v.FieldByName("Version").IsValid() || v.FieldByName("DbVersion").IsValid() || v.FieldByName("BuildDate").IsValid() {
			t.Error("static config discloses versions")
		}

		// Dynamic config
		if len(r.Payload.DynamicConfig) != 1 || *r.Payload.DynamicConfig[0].Key != string(data.ConfigKeyOperationNewOwnerEnabled) {
			t.Errorf("DynamicConfig = %v, want the newOwner item only", r.Payload.DynamicConfig)
		}

		// Plugin config
		var ids []string
		for _, p := range r.Payload.PluginConfig.Plugins {
			ids = append(ids, p.ID)
		}
		slices.Sort(ids)
		if want := []string{"acme", "brand"}; !reflect.DeepEqual(ids, want) {
			t.Errorf("PluginConfig.Plugins IDs = %v, want %v", ids, want)
		}
		if l, want := r.Payload.PluginConfig.Logo, (&models.PluginUILogo{URL: "brand/logo.svg"}); !reflect.DeepEqual(l, want) {
			t.Errorf("PluginConfig.Logo = %+v, want %+v", l, want)
		}
	})
}

func TestConfigVersionsGet(t *testing.T) {
	release := &mockReleaseMetadata{name: "v2.0 Boo", version: "v2.0", pageURL: "https://example.com/v2.0"}
	plugins := map[string]*plugin.Config{"zeta": {Version: "0.1"}, "acme": {Version: "1.2"}, "mid": {Version: "v3"}}

	tests := []struct {
		name       string
		user       *data.User
		count      int
		countErr   error
		latest     iintf.ReleaseMetadata
		upgradable bool
		plugins    map[string]*plugin.Config
		wantErr    *exmodels.Error
		wantCounts int
		want       *models.InstanceVersions
	}{
		{"anyone else            ", regularUser, 0, nil, release, true, plugins, exmodels.ErrorNotDomainOwner, 1, nil},
		{"owner count fails      ", regularUser, 0, errDB, release, true, plugins, exmodels.ErrorUnknown, 1, nil},
		{"domain owner           ", regularUser, 2, nil, release, true, plugins, nil, 1,
			&models.InstanceVersions{Current: "1.2.3", BuildDate: strfmt.DateTime(testBuildDate)}},
		{"superuser              ", superuser, 0, nil, release, true, plugins, nil, 0,
			&models.InstanceVersions{
				Current:       "1.2.3",
				BuildDate:     strfmt.DateTime(testBuildDate),
				DbVersion:     "DB 17",
				IsUpgradable:  new(true),
				LatestRelease: &models.ReleaseMetadata{Name: "v2.0 Boo", Version: "v2.0", PageURL: "https://example.com/v2.0"},
				Plugins: []*models.PluginVersion{
					{ID: "acme", Version: "1.2"},
					{ID: "mid", Version: "v3"},
					{ID: "zeta", Version: "0.1"},
				},
			}},
		{"superuser, nothing new ", superuser, 0, nil, nil, false, nil, nil, 0,
			&models.InstanceVersions{
				Current:      "1.2.3",
				BuildDate:    strfmt.DateTime(testBuildDate),
				DbVersion:    "DB 17",
				IsUpgradable: new(false),
				Plugins:      []*models.PluginVersion{},
			}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m := &mockConfigServiceManager{
				mockServiceManager: &mockServiceManager{domain: &mockDomainService{count: tt.count, countErr: tt.countErr}},
				plugins:            &mockPluginManager{cfgs: tt.plugins},
				version:            &mockVersionService{latest: tt.latest, upgradable: tt.upgradable},
			}
			setupServices(t, m)

			r := ConfigVersionsGet(api_general.ConfigVersionsGetParams{}, tt.user)
			checkError(t, asError(r), tt.wantErr, "")
			if c := m.domain.countCall; c != tt.wantCounts {
				t.Errorf("CountForUser() called %d times, want %d", c, tt.wantCounts)
			}
			if tt.wantErr != nil {
				return
			}
			ok, isOK := r.(*api_general.ConfigVersionsGetOK)
			if !isOK {
				t.Fatalf("got response %T, want OK", r)
			}
			if !reflect.DeepEqual(ok.Payload, tt.want) {
				t.Errorf("payload = %+v, want %+v", ok.Payload, tt.want)
			}
		})
	}
}

func Test_pluginConfigToDTO(t *testing.T) {
	setupServices(t, &mockServiceManager{i18n: &mockConfigI18nService{}})
	cfg := &plugin.Config{
		Version: "1.0",
		Path:    "acme",
		UIPlugs: []plugin.UIPlug{
			{Location: "sidebar.main", Label: intf.NewMsg("menuItem"), Icon: &plugin.UIIcon{Width: 16, Height: 24, Path: "icon.svg"}, ComponentTag: "acme-page", Path: "page"},
			{Location: "footer.menu", ComponentTag: "acme-footer"},
		},
		UIResources: []plugin.UIResource{
			{Type: "script", URL: "en/main.js", Language: "en"},
			{Type: "script", URL: "de/main.js", Language: "de"},
			{Type: "stylesheet", URL: "main.css", Rel: "stylesheet"},
		},
	}

	tests := []struct {
		name     string
		lang     string
		wantURLs []string
	}{
		{"language the plugin has  ", "de", []string{"de/main.js", "main.css"}},
		{"language the plugin lacks", "fr", []string{"en/main.js", "main.css"}},
		{"default language         ", "en", []string{"en/main.js", "main.css"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := pluginConfigToDTO("acme", cfg, tt.lang)
			if got.ID != "acme" || got.Path != "acme" {
				t.Errorf("got {ID: %q, Path: %q}, want {ID: \"acme\", Path: \"acme\"}", got.ID, got.Path)
			}

			// Plugs: the label is translated in the requested language, and the icon only provided when there is one
			wantPlugs := []*models.PluginUIPlugConfig{
				{ComponentTag: "acme-page", Icon: &models.PluginUIIcon{Width: 16, Height: 24, Path: "icon.svg"},
					Label: tt.lang + ":acme:menuItem", Location: "sidebar.main", Path: "page"},
				{ComponentTag: "acme-footer", Location: "footer.menu"},
			}
			if !reflect.DeepEqual(got.UIPlugs, wantPlugs) {
				t.Errorf("UIPlugs = %+v, want %+v", got.UIPlugs, wantPlugs)
			}

			// Resources: only those of the served language, plus language-neutral ones
			var urls []string
			for _, r := range got.UIResources {
				urls = append(urls, r.URL)
			}
			if !reflect.DeepEqual(urls, tt.wantURLs) {
				t.Errorf("UIResources URLs = %v, want %v", urls, tt.wantURLs)
			}
			if r := got.UIResources[1]; r.Type != "stylesheet" || r.Rel != "stylesheet" {
				t.Errorf("UIResources[1] = %+v, want a stylesheet", r)
			}
		})
	}
}

// Test_pluginResourceLang verifies which UI bundle a plugin is served in: the user's language when the plugin has one
// for it, and the default UI language otherwise -- including when the plugin localises its UI not at all
func Test_pluginLogoToDTO(t *testing.T) {
	setupServices(t, &mockServiceManager{i18n: &mockConfigI18nService{}})
	tests := []struct {
		name string
		logo *plugin.UILogo
		want *models.PluginUILogo
	}{
		{"no logo      ", nil, nil},
		{"URL only     ", &plugin.UILogo{URL: "logo.svg"}, &models.PluginUILogo{URL: "acme/logo.svg"}},
		{"URL, icon    ", &plugin.UILogo{URL: "img/logo.svg", IconURL: "img/icon.svg"}, &models.PluginUILogo{URL: "acme/img/logo.svg", IconURL: "acme/img/icon.svg"}},
		{"URL, alt text", &plugin.UILogo{URL: "logo.png", Alt: intf.NewMsg("logoAlt")}, &models.PluginUILogo{URL: "acme/logo.png", Alt: "de:acme:logoAlt"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := pluginLogoToDTO("acme", &plugin.Config{Version: "1.0", Path: "acme", UILogo: tt.logo}, "de")
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("pluginLogoToDTO() = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func Test_pluginResourceLang(t *testing.T) {
	localised := &plugin.Config{UIResources: []plugin.UIResource{
		{Type: "script", URL: "p/en/main-1.js", Language: "en"},
		{Type: "script", URL: "p/de/main-2.js", Language: "de"},
		{Type: "script", URL: "p/common.js"},
	}}
	neutral := &plugin.Config{UIResources: []plugin.UIResource{{Type: "script", URL: "p/main.js"}}}

	tests := []struct {
		name string
		cfg  *plugin.Config
		lang string
		want string
	}{
		{"Language the plugin has         ", localised, "de", "de"},
		{"Language the plugin doesn't have", localised, "fr", "en"},
		{"Plugin with no localised bundles", neutral, "de", "en"},
		{"Plugin with no resources at all ", &plugin.Config{}, "de", "en"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := pluginResourceLang(tt.cfg, tt.lang); got != tt.want {
				t.Errorf("pluginResourceLang(%q) = %q, want %q", tt.lang, got, tt.want)
			}
		})
	}
}
