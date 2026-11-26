package svc

import (
	"net/http"
	"reflect"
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

// TestPluginManager_initPlugin_logo verifies a plugin's logo URLs get normalised, a logo must have a URL, and the
// plugin's own logo is left untouched
func TestPluginManager_initPlugin_logo(t *testing.T) {
	tests := []struct {
		name     string
		logo     *cplugin.UILogo
		wantErr  bool
		wantLogo *cplugin.UILogo
	}{
		{"no logo         ", nil, false, nil},
		{"no URL          ", &cplugin.UILogo{IconURL: "icon.svg"}, true, nil},
		{"blank URL       ", &cplugin.UILogo{URL: " / "}, true, nil},
		{"URL only        ", &cplugin.UILogo{URL: "logo.svg"}, false, &cplugin.UILogo{URL: "logo.svg"}},
		{"padded URLs, alt", &cplugin.UILogo{URL: " /img/logo.svg ", IconURL: "//icon.png", Alt: intf.NewMsg("acme")}, false, &cplugin.UILogo{URL: "img/logo.svg", IconURL: "icon.png", Alt: intf.NewMsg("acme")}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var orig cplugin.UILogo
			if tt.logo != nil {
				orig = *tt.logo
			}
			got, err := (&pluginManager{}).initPlugin(&fakePlugin{cfg: cplugin.Config{Version: "1", Path: "acme", UILogo: tt.logo}}, nil)
			if (err != nil) != tt.wantErr {
				t.Fatalf("initPlugin() error = %v, wantErr %v", err, tt.wantErr)
			}
			if tt.wantErr {
				return
			}
			if !reflect.DeepEqual(got.UILogo, tt.wantLogo) {
				t.Errorf("initPlugin() logo = %+v, want %+v", got.UILogo, tt.wantLogo)
			}
			if tt.logo != nil && !reflect.DeepEqual(*tt.logo, orig) {
				t.Errorf("initPlugin() changed the plugin's own logo to %+v, want %+v", *tt.logo, orig)
			}
		})
	}
}

// TestPluginManager_addEntry verifies a plugin can't repeat the ID of a loaded one, and only one plugin may replace the
// logo
func TestPluginManager_addEntry(t *testing.T) {
	logo := &cplugin.UILogo{URL: "logo.svg"}
	entry := func(id string, logo *cplugin.UILogo) *pluginEntry {
		return &pluginEntry{id: id, c: &cplugin.Config{Path: id, UILogo: logo}}
	}
	tests := []struct {
		name    string
		loaded  []*pluginEntry
		add     *pluginEntry
		wantErr string
	}{
		{"first plugin         ", nil, entry("a", nil), ""},
		{"first plugin, logo   ", nil, entry("a", logo), ""},
		{"distinct IDs         ", []*pluginEntry{entry("a", nil)}, entry("b", nil), ""},
		{"one logo, loaded     ", []*pluginEntry{entry("a", logo)}, entry("b", nil), ""},
		{"one logo, added      ", []*pluginEntry{entry("a", nil)}, entry("b", logo), ""},
		{"duplicate ID         ", []*pluginEntry{entry("a", nil)}, entry("a", nil), `duplicate plugin ID "a" returned by library "b.so"`},
		{"two logos            ", []*pluginEntry{entry("a", logo), entry("b", nil)}, entry("c", logo), `plugins "a" and "c" (library "b.so") both replace the logo`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pm := &pluginManager{plugs: map[string]*pluginEntry{}}
			for _, pe := range tt.loaded {
				pm.plugs[pe.id] = pe
			}
			err := pm.addEntry(tt.add, "b.so")
			gotErr := ""
			if err != nil {
				gotErr = err.Error()
			}
			if gotErr != tt.wantErr {
				t.Fatalf("addEntry() error = %q, want %q", gotErr, tt.wantErr)
			}
			if wantLen := len(tt.loaded) + 1; err == nil && (len(pm.plugs) != wantLen || pm.plugs[tt.add.id] != tt.add) {
				t.Errorf("addEntry() left %d plugins, want %d including the added one", len(pm.plugs), wantLen)
			} else if err != nil && len(pm.plugs) != len(tt.loaded) {
				t.Errorf("addEntry() left %d plugins after an error, want %d", len(pm.plugs), len(tt.loaded))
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
