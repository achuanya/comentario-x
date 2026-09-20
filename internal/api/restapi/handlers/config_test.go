package handlers

import (
	"testing"

	"gitlab.com/comentario/comentario/extend/plugin"
)

// Test_pluginResourceLang verifies which UI bundle a plugin is served in: the user's language when the plugin has one
// for it, and the default UI language otherwise -- including when the plugin localises its UI not at all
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
