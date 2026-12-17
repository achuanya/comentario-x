package handlers

import (
	"strings"
	"testing"

	"gitlab.com/comentario/comentario/internal/data"
)

func Test_embedLegalURL(t *testing.T) {
	const (
		domainURL   = "https://domain.example.com/tos"
		defaultURL  = "https://default.example.com/tos"
		staticURL   = "https://static.example.com/tos"
		key         = data.DomainConfigKeyLegalTosURL
		defaultsKey = data.ConfigKeyDomainDefaultsPrefix + key
	)
	tests := []struct {
		name         string
		domainValue  string
		defaultValue string
		want         string
	}{
		{"nothing set       ", "", "", staticURL},
		{"domain default set", "", defaultURL, defaultURL},
		{"domain set        ", domainURL, "", domainURL},
		{"both set          ", domainURL, defaultURL, domainURL},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			setupServices(t, &mockServiceManager{dynConfig: &mockDynConfigService{
				strings: map[data.DynConfigItemKey]string{defaultsKey: tt.defaultValue},
			}})
			if got := embedLegalURL(data.DynConfigMap{key: {Value: tt.domainValue}}, key, staticURL); got != tt.want {
				t.Errorf("embedLegalURL() = %q, want %q", got, tt.want)
			}
		})
	}
}
