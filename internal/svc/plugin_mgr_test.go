package svc

import (
	"net/http"
	"testing"

	"gitlab.com/comentario/comentario/extend/intf"
	cplugin "gitlab.com/comentario/comentario/extend/plugin"
)

// fakePlugin is a plugin that does nothing but report the given config
type fakePlugin struct{ cfg cplugin.Config }

func (p *fakePlugin) ID() string                               { return "fake" }
func (p *fakePlugin) Init(cplugin.HostApp, intf.Decoder) error { return nil }
func (p *fakePlugin) Config() cplugin.Config                   { return p.cfg }
func (p *fakePlugin) APIHandler() http.Handler                 { return nil }
func (p *fakePlugin) StaticHandler() http.Handler              { return nil }
func (p *fakePlugin) HandleEvent(any, intf.Tx) error           { return nil }

// TestPluginManager_initPlugin verifies a plugin must report its version, and its config gets normalised
func TestPluginManager_initPlugin(t *testing.T) {
	tests := []struct {
		name     string
		cfg      cplugin.Config
		wantErr  bool
		wantVer  string
		wantPath string
	}{
		{"no version           ", cplugin.Config{Path: "foo"}, true, "", ""},
		{"blank version        ", cplugin.Config{Version: " \t", Path: "foo"}, true, "", ""},
		{"version              ", cplugin.Config{Version: "1.0.2", Path: "foo"}, false, "1.0.2", "foo"},
		{"padded version, path ", cplugin.Config{Version: " v2 ", Path: "/foo/bar/"}, false, "v2", "foo/bar"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := (&pluginManager{}).initPlugin(&fakePlugin{cfg: tt.cfg}, nil)
			if (err != nil) != tt.wantErr {
				t.Fatalf("initPlugin() error = %v, wantErr %v", err, tt.wantErr)
			}
			if tt.wantErr {
				return
			}
			if got.Version != tt.wantVer || got.Path != tt.wantPath {
				t.Errorf("initPlugin() = {Version: %q, Path: %q}, want {Version: %q, Path: %q}", got.Version, got.Path, tt.wantVer, tt.wantPath)
			}
		})
	}
}

// TestPluginConnector_UILangFor verifies a plugin is only ever handed a language the frontend is actually served in: a
// user's language can be any of the ones the messages are translated into, and a URL naming one the frontend doesn't
// have leads nowhere
func TestPluginConnector_UILangFor(t *testing.T) {
	// The connector asks the i18n service, which panics unless it's been initialised
	useTestI18nService(t)
	c := newPluginConnector("acme")
	tests := []struct {
		name   string
		langID string
		want   string
	}{
		{"a frontend language             ", "en", "en"},
		{"a message-only language         ", "ru", "en"},
		{"a regional variant of one       ", "fr-CH", "en"},
		{"no language at all              ", "", "en"},
		{"something that isn't a language ", "nonsense", "en"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := c.UILangFor(tt.langID); got != tt.want {
				t.Errorf("UILangFor(%q) = %q, want %q", tt.langID, got, tt.want)
			}
		})
	}
}
