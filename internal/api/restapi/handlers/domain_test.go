package handlers

import (
	"testing"

	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/data"
)

func Test_domainConvertExtensions(t *testing.T) {
	// Akismet and Perspective are available, APILayer isn't, plus two exclusive (CAPTCHA) extensions
	captchaParams := []data.DomainExtensionParam{{Name: "secret", Type: models.DomainExtensionParamTypeString, Secret: true}}
	setupServices(t, &mockServiceManager{domainExtReg: &mockDomainExtensionRegistry{exts: []*data.DomainExtension{
		data.DomainExtensions[models.DomainExtensionIDAkismet],
		data.DomainExtensions[models.DomainExtensionIDPerspective],
		{ID: "capA", Name: "Captcha A", Kind: models.DomainExtensionKindCaptcha, Params: captchaParams},
		{ID: "capB", Name: "Captcha B", Kind: models.DomainExtensionKindCaptcha, Params: captchaParams},
	}}})

	mask := data.DomainExtensionMask
	stored := []*data.DomainExtension{
		{ID: models.DomainExtensionIDAkismet, Config: "apiKey=stored", Params: data.DomainExtensions[models.DomainExtensionIDAkismet].Params},
	}
	ext := func(id models.DomainExtensionID, config string) *models.DomainExtension {
		return &models.DomainExtension{ID: id, Config: config}
	}
	tests := []struct {
		name        string
		in          []*models.DomainExtension
		stored      []*data.DomainExtension
		wantErr     *exmodels.Error
		wantDetails string
		wantConfigs []string
	}{
		{"none", nil, nil, nil, "", nil},
		{"valid configs", []*models.DomainExtension{ext("akismet", "apiKey=k"), ext("perspective", "toxicity=0.2\nthreat=")}, nil, nil, "",
			[]string{"apiKey=k", "toxicity=0.2\nthreat="}},
		{"empty config", []*models.DomainExtension{ext("akismet", "")}, nil, nil, "", []string{""}},
		{"unknown", []*models.DomainExtension{ext("bogus", "")}, nil, exmodels.ErrorInvalidPropertyValue,
			`unknown extension (ID="bogus")`, nil},
		{"unavailable", []*models.DomainExtension{ext("apiLayer.spamChecker", "")}, nil, exmodels.ErrorInvalidPropertyValue,
			`extension (ID="apiLayer.spamChecker") is disabled`, nil},
		{"invalid config", []*models.DomainExtension{ext("perspective", "toxicity=2")}, nil, exmodels.ErrorInvalidPropertyValue,
			`extension (ID="perspective"): toxicity: 2 is greater than 1`, nil},
		{"unknown param", []*models.DomainExtension{ext("akismet", "name=akismet")}, nil, exmodels.ErrorInvalidPropertyValue,
			`extension (ID="akismet"): name: unknown parameter`, nil},
		{"mask kept", []*models.DomainExtension{ext("akismet", "# Key\napiKey="+mask)}, stored, nil, "",
			[]string{"# Key\napiKey=stored"}},
		{"mask, nothing stored", []*models.DomainExtension{ext("akismet", "apiKey="+mask)}, nil, exmodels.ErrorInvalidPropertyValue,
			`extension (ID="akismet"): apiKey: the value is hidden and there is no stored value to keep: enter it again`, nil},
		{"mask, other stored", []*models.DomainExtension{ext("perspective", "apiKey="+mask)}, stored, exmodels.ErrorInvalidPropertyValue,
			"", nil},
		{"one exclusive", []*models.DomainExtension{ext("akismet", ""), ext("capA", "secret=s")}, nil, nil, "", []string{"", "secret=s"}},
		{"two exclusive", []*models.DomainExtension{ext("capA", ""), ext("capB", "")}, nil, exmodels.ErrorInvalidPropertyValue,
			`extensions "capA" and "capB" are both of kind "captcha", of which only one can be enabled`, nil},
		{"duplicate", []*models.DomainExtension{ext("akismet", ""), ext("akismet", "")}, nil, exmodels.ErrorInvalidPropertyValue,
			`extension "akismet" is listed more than once`, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, errm := domainConvertExtensions(tt.in, tt.stored)
			checkError(t, errm, tt.wantErr, tt.wantDetails)
			if tt.wantErr != nil {
				return
			}
			if len(got) != len(tt.wantConfigs) {
				t.Fatalf("got %d extensions, want %d", len(got), len(tt.wantConfigs))
			}
			for i, de := range got {
				if de.ID != tt.in[i].ID || de.Config != tt.wantConfigs[i] {
					t.Errorf("extension #%d = {%q, %q}, want {%q, %q}", i, de.ID, de.Config, tt.in[i].ID, tt.wantConfigs[i])
				}
				if de.Kind == "" || len(de.Params) == 0 {
					t.Errorf("extension #%d lacks the kind or params from the registry: %+v", i, de)
				}
			}
		})
	}
}
