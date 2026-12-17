package data

import (
	"strings"
	"testing"
)

func TestDynConfigItem_AsBool(t *testing.T) {
	tests := []struct {
		name  string
		value string
		want  bool
	}{
		{"empty  ", "", false},
		{"true   ", "true", true},
		{"false  ", "false", false},
		{"garbage", "@%^", false},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			ci := &DynConfigItem{Value: tt.value}
			if got := ci.AsBool(); got != tt.want {
				t.Errorf("AsBool() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDynConfigItem_AsInt(t *testing.T) {
	tests := []struct {
		name     string
		value    string
		defValue string
		min      int
		max      int
		want     int
	}{
		{"empty value, empty default                  ", "", "", 0, 999, 0},
		{"invalid value, invalid default              ", "foo", "bar", 0, 999, 0},
		{"invalid value, valid default                ", "foo", "42", 0, 999, 42},
		{"valid value, valid default                  ", "16", "42", 0, 999, 16},
		{"negative value, valid default               ", "-10", "42", -999, 999, -10},
		{"invalid value, invalid default, negative min", "foo", "bar", -517, 999, -517},
		{"invalid value, valid default < min          ", "foo", "42", 50, 999, 50},
		{"valid value < min, valid default < min      ", "16", "142", 50, 999, 50},
		{"invalid value, valid default > max          ", "foo", "1042", 50, 999, 999},
		{"valid value > max, valid default > max      ", "500016", "242", 50, 999, 999},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			ci := &DynConfigItem{Value: tt.value, DefaultValue: tt.defValue, Min: tt.min, Max: tt.max}
			if got := ci.AsInt(); got != tt.want {
				t.Errorf("AsInt() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDynConfigItem_ValidateValue_Options(t *testing.T) {
	ci := DefaultDynInstanceConfig[ConfigKeyAuthCaptchaProvider]
	for _, v := range CaptchaProviderIDs {
		if err := ci.ValidateValue(v); err != nil {
			t.Errorf("ValidateValue(%q) = %v, want no error", v, err)
		}
	}
	for _, v := range []string{"", "None", "foo"} {
		if err := ci.ValidateValue(v); err == nil {
			t.Errorf("ValidateValue(%q) succeeded, want an error", v)
		}
	}
	if dto := ci.ToDTO(ConfigKeyAuthCaptchaProvider); len(dto.Options) != len(CaptchaProviderIDs) {
		t.Errorf("ToDTO().Options = %v, want %v", dto.Options, CaptchaProviderIDs)
	}
}

func TestDynConfigItem_ValidateValue_URL(t *testing.T) {
	const base = "https://example.com/"
	tests := []struct {
		name    string
		value   string
		wantErr bool
	}{
		{"empty          ", "", false},
		{"https          ", "https://example.com/tos", false},
		{"http           ", "http://example.com/tos", false},
		{"query, fragment", "https://example.com/legal?lang=en#tos", false},
		{"max length     ", base + strings.Repeat("a", 255-len(base)), false},
		{"too long       ", base + strings.Repeat("a", 256-len(base)), true},
		{"blank          ", " ", true},
		{"relative       ", "/tos", true},
		{"no scheme      ", "example.com/tos", true},
		{"no host        ", "https:///tos", true},
		{"javascript     ", "javascript:alert(1)", true},
		{"other scheme   ", "ftp://example.com/tos", true},
	}
	for _, key := range []DynConfigItemKey{DomainConfigKeyLegalPrivacyPolicyURL, DomainConfigKeyLegalTosURL} {
		ci := DefaultDynInstanceConfig[ConfigKeyDomainDefaultsPrefix+key]
		for _, tt := range tests {
			t.Run(string(key)+"/"+strings.TrimSpace(tt.name), func(t *testing.T) {
				if err := ci.ValidateValue(tt.value); (err != nil) != tt.wantErr {
					t.Errorf("ValidateValue(%q) error = %v, wantErr %v", tt.value, err, tt.wantErr)
				}
			})
		}
	}
}

func TestDynConfigMap_GetString(t *testing.T) {
	m := DynConfigMap{"foo": {Value: "bar"}}
	if got := m.GetString("foo"); got != "bar" {
		t.Errorf("GetString(foo) = %q, want %q", got, "bar")
	}
	if got := m.GetString("unknown"); got != "" {
		t.Errorf("GetString(unknown) = %q, want empty", got)
	}
}
