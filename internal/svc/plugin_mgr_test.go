package svc

import "testing"

// TestPluginConnector_UILangFor verifies a plugin is only ever handed a language the frontend is actually served in: a
// user's language can be any of the ones the messages are translated into, and a URL naming one the frontend doesn't
// have leads nowhere
func TestPluginConnector_UILangFor(t *testing.T) {
	// The connector asks the i18n service, which panics unless it's been initialised
	useTestI18nService(t)
	c := newPluginConnector("claro")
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
