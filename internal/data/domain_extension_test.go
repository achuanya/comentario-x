package data

import (
	"reflect"
	"strings"
	"testing"

	"gitlab.com/comentario/comentario/internal/api/models"
)

// testExtension returns an extension with a secret, a string, and a bounded number parameter, configured as given
func testExtension(config string) *DomainExtension {
	return &DomainExtension{
		ID:     "test",
		Name:   "Test",
		Kind:   models.DomainExtensionKindCommentScanner,
		Config: config,
		Params: []DomainExtensionParam{
			{Name: "apiKey", Type: models.DomainExtensionParamTypeString, Secret: true},
			{Name: "siteKey", Type: models.DomainExtensionParamTypeString, Public: true},
			{Name: "level", Type: models.DomainExtensionParamTypeNumber, Default: "0.5", Min: new(0.0), Max: new(1.0)},
		},
	}
}

func TestDomainExtensions_DefaultConfig(t *testing.T) {
	// The default configs generated from the params must stay what they were when they were hard-coded, or existing
	// domains storing an empty (i.e. default) config would change their meaning
	tests := []struct {
		id   models.DomainExtensionID
		want string
	}{
		{models.DomainExtensionIDAkismet, "#apiKey=..."},
		{models.DomainExtensionIDPerspective, "#apiKey=...\ntoxicity=0.5\nsevereToxicity=0.5\nidentityAttack=0.5\ninsult=0.5\nprofanity=0.5\nthreat=0.5"},
		{models.DomainExtensionIDAPILayerDotSpamChecker, "#apiKey=...\nthreshold=5"},
		{models.DomainExtensionIDComentarioDotPow, "maxNumber=100000"},
		{models.DomainExtensionIDCloudflareDotTurnstile, "#siteKey=...\n#secret=..."},
		{models.DomainExtensionIDHcaptcha, "#siteKey=...\n#secret=..."},
		{models.DomainExtensionIDGoogleDotRecaptcha2, "#siteKey=...\n#secret=..."},
		{models.DomainExtensionIDGoogleDotRecaptcha3, "#siteKey=...\n#secret=...\nminScore=0.5"},
	}
	for _, tt := range tests {
		t.Run(string(tt.id), func(t *testing.T) {
			de := DomainExtensions[tt.id]
			if got := de.DefaultConfig(); got != tt.want {
				t.Errorf("DefaultConfig() = %q, want %q", got, tt.want)
			}
			// The default config must also be valid, given the instance provides a key
			c := *de
			c.Config = c.DefaultConfig()
			c.KeyProvided = true
			if err := c.ValidateConfig(); err != nil {
				t.Errorf("ValidateConfig() on the default config = %v", err)
			}
		})
	}
}

func TestDomainExtensions_Catalogue(t *testing.T) {
	for id, de := range DomainExtensions {
		if de.ID != id {
			t.Errorf("extension %q is listed under %q", de.ID, id)
		}
		if de.Kind == "" {
			t.Errorf("extension %q has no kind", id)
		}
		if err := de.Kind.Validate(nil); err != nil {
			t.Errorf("extension %q has an invalid kind: %v", id, err)
		}
	}
}

func TestDomainExtension_CloneWithClearance(t *testing.T) {
	de := testExtension("# Comment\napiKey=s3cret\nsiteKey=pub\nlevel=0.3")
	de.KeyRequired, de.KeyProvided = true, true
	masked := *de
	masked.Config = "# Comment\napiKey=" + DomainExtensionMask + "\nsiteKey=pub\nlevel=0.3"
	stripped := *de
	stripped.Config = ""
	tests := []struct {
		name  string
		super bool
		owner bool
		want  *DomainExtension
	}{
		{"regular user", false, false, &stripped},
		{"superuser   ", true, false, &masked},
		{"owner       ", false, true, &masked},
		{"super&owner ", true, true, &masked},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := de.CloneWithClearance(tt.super, tt.owner)
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("CloneWithClearance() = %v, want %v", got, tt.want)
			}
			if got == de {
				t.Error("CloneWithClearance() returned the original instead of a clone")
			}
		})
	}
	if de.Config != "# Comment\napiKey=s3cret\nsiteKey=pub\nlevel=0.3" {
		t.Errorf("CloneWithClearance() modified the original: Config = %q", de.Config)
	}
}

func TestDomainExtension_ConfigParams(t *testing.T) {
	got := testExtension("# apiKey=commented\n\napiKey = s3cret \nbogus line\nlevel=0.1=2\n=x").ConfigParams()
	want := map[string]string{"apiKey": "s3cret", "level": "0.1=2"}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("ConfigParams() = %v, want %v", got, want)
	}
}

func TestDomainExtension_Exclusive(t *testing.T) {
	if (&DomainExtension{Kind: models.DomainExtensionKindCommentScanner}).Exclusive() {
		t.Error("comment scanners must not be exclusive")
	}
	if !(&DomainExtension{Kind: models.DomainExtensionKindCaptcha}).Exclusive() {
		t.Error("CAPTCHA providers must be exclusive")
	}
}

func TestDomainExtension_HasDefaultConfig(t *testing.T) {
	tests := []struct {
		config string
		want   bool
	}{
		{"#apiKey=...\n#siteKey=...\nlevel=0.5", true},
		{"  #apiKey=...\n#siteKey=...\nlevel=0.5\n", true},
		{"#apiKey=...\n#siteKey=...\nlevel=0.6", false},
		{"", false},
	}
	for _, tt := range tests {
		if got := testExtension(tt.config).HasDefaultConfig(); got != tt.want {
			t.Errorf("HasDefaultConfig(%q) = %v, want %v", tt.config, got, tt.want)
		}
	}
}

func TestDomainExtension_MaskSecrets(t *testing.T) {
	tests := []struct {
		name   string
		config string
		want   string
	}{
		{"empty        ", "", ""},
		{"no secrets   ", "siteKey=pub\nlevel=1", "siteKey=pub\nlevel=1"},
		{"secret       ", "apiKey=s3cret", "apiKey=" + DomainExtensionMask},
		{"spaced key   ", "  apiKey  = s3cret ", "  apiKey  =" + DomainExtensionMask},
		{"empty secret ", "apiKey=", "apiKey="},
		{"commented    ", "#apiKey=s3cret", "#apiKey=s3cret"},
		{"value with = ", "apiKey=a=b", "apiKey=" + DomainExtensionMask},
		{"mixed        ", "# Keys\napiKey=s3cret\n\nsiteKey=pub", "# Keys\napiKey=" + DomainExtensionMask + "\n\nsiteKey=pub"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := testExtension(tt.config).MaskSecrets(); got != tt.want {
				t.Errorf("MaskSecrets() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestDomainExtension_UnmaskSecrets(t *testing.T) {
	m := DomainExtensionMask
	tests := []struct {
		name    string
		config  string
		stored  *DomainExtension
		want    string
		wantErr string
	}{
		{"no mask         ", "apiKey=new", testExtension("apiKey=old"), "apiKey=new", ""},
		{"masked, stored  ", "# Keys\napiKey=" + m + "\nlevel=1", testExtension("apiKey=old\nlevel=0"), "# Keys\napiKey=old\nlevel=1", ""},
		{"spaced          ", " apiKey = " + m + " ", testExtension("apiKey=old"), " apiKey =old", ""},
		{"masked, nil     ", "apiKey=" + m, nil, "", "the value is hidden"},
		{"masked, unset   ", "apiKey=" + m, testExtension("level=1"), "", "the value is hidden"},
		{"masked, stored m", "apiKey=" + m, testExtension("apiKey=" + m), "", "the value is hidden"},
		{"mask, non-secret", "siteKey=" + m, nil, "siteKey=" + m, ""},
		{"mask, commented ", "#apiKey=" + m, nil, "#apiKey=" + m, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			de := testExtension(tt.config)
			err := de.UnmaskSecrets(tt.stored)
			switch {
			case tt.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tt.wantErr)):
				t.Errorf("UnmaskSecrets() error = %v, want one containing %q", err, tt.wantErr)
			case tt.wantErr == "" && err != nil:
				t.Errorf("UnmaskSecrets() error = %v, want none", err)
			case tt.wantErr == "" && de.Config != tt.want:
				t.Errorf("UnmaskSecrets() config = %q, want %q", de.Config, tt.want)
			}
		})
	}
}

func TestDomainExtension_ValidateConfig(t *testing.T) {
	tests := []struct {
		name    string
		config  string
		wantErr string
	}{
		{"empty            ", "", ""},
		{"comments, blanks ", "# Comment\n\n   \n  # indented", ""},
		{"all set          ", "apiKey=k\nsiteKey=s\nlevel=0.25", ""},
		{"empty values     ", "apiKey=\nlevel=", ""},
		{"bounds           ", "level=0", ""},
		{"upper bound      ", "level=1", ""},
		{"spaces           ", " level = 0.5 ", ""},
		{"no =             ", "apiKey", "line 1: expected key=value"},
		{"no key           ", "# ok\n=value", "line 2: missing key"},
		{"unknown key      ", "foo=bar", "foo: unknown parameter"},
		{"case matters     ", "APIKEY=x", "APIKEY: unknown parameter"},
		{"repeated key     ", "level=0.1\nlevel=0.2", "level: specified more than once"},
		{"not a number     ", "level=abc", `level: "abc" is not a number`},
		{"NaN              ", "level=NaN", "is not a number"},
		{"Inf              ", "level=Inf", "is not a number"},
		{"below min        ", "level=-0.1", "level: -0.1 is less than 0"},
		{"above max        ", "level=1.5", "level: 1.5 is greater than 1"},
		{"too long         ", "# " + strings.Repeat("x", MaxDomainExtensionConfigLength), "longer than 4096"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := testExtension(tt.config).ValidateConfig()
			if tt.wantErr == "" && err != nil {
				t.Errorf("ValidateConfig() = %v, want no error", err)
			} else if tt.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tt.wantErr)) {
				t.Errorf("ValidateConfig() = %v, want an error containing %q", err, tt.wantErr)
			}
		})
	}
}

func TestDomainExtensionParam_Validate_Integer(t *testing.T) {
	p := DomainExtensionParam{Name: "count", Type: models.DomainExtensionParamTypeInteger, Min: new(10.0), Max: new(1000.0)}
	tests := []struct {
		value   string
		wantErr string
	}{
		{"10", ""},
		{"1000", ""},
		{"500", ""},
		{"9", "count: 9 is less than 10"},
		{"1001", "count: 1001 is greater than 1000"},
		{"100000000", "count: 100000000 is greater than 1000"},
		{"5e2", `count: "5e2" is not an integer`},
		{"50.0", `count: "50.0" is not an integer`},
		{"abc", `count: "abc" is not an integer`},
	}
	for _, tt := range tests {
		t.Run(tt.value, func(t *testing.T) {
			err := p.Validate(tt.value)
			if tt.wantErr == "" && err != nil {
				t.Errorf("Validate(%q) = %v, want no error", tt.value, err)
			} else if tt.wantErr != "" && (err == nil || err.Error() != tt.wantErr) {
				t.Errorf("Validate(%q) = %v, want %q", tt.value, err, tt.wantErr)
			}
		})
	}
}

func TestDomainExtension_ValidateConfig_KeyParts(t *testing.T) {
	tests := []struct {
		name        string
		keyRequired bool
		keyProvided bool
		config      string
		wantErr     string
	}{
		{"no key, not required    ", false, false, "", ""},
		{"no key, instance key    ", true, true, "", ""},
		{"no key, no instance key ", true, false, "minScore=0.5", "siteKey, secret: must be set, as no key is configured"},
		{"commented out, no inst. ", true, false, "#siteKey=a\n#secret=b", "siteKey, secret: must be set"},
		{"empty values, no inst.  ", true, false, "siteKey=\nsecret=", "siteKey, secret: must be set"},
		{"full key, no inst. key  ", true, false, "siteKey=a\nsecret=b", ""},
		{"full key, instance key  ", true, true, "siteKey=a\nsecret=b", ""},
		{"site key only           ", true, true, "siteKey=a", "secret: must be set together with siteKey"},
		{"secret only             ", true, false, "secret=b", "siteKey: must be set together with secret"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			de := *DomainExtensions[models.DomainExtensionIDGoogleDotRecaptcha3]
			de.KeyRequired = tt.keyRequired
			de.KeyProvided = tt.keyProvided
			de.Config = tt.config
			err := de.ValidateConfig()
			if tt.wantErr == "" && err != nil {
				t.Errorf("ValidateConfig() = %v, want no error", err)
			} else if tt.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tt.wantErr)) {
				t.Errorf("ValidateConfig() = %v, want an error containing %q", err, tt.wantErr)
			}
		})
	}
}

func TestDomainExtension_ToDTO(t *testing.T) {
	de := testExtension("level=1")
	de.KeyRequired = true
	got := de.ToDTO()
	if got.ID != "test" || got.Name != "Test" || got.Config != "level=1" || got.Kind != models.DomainExtensionKindCommentScanner {
		t.Errorf("ToDTO() = %+v: wrong ID, name, config, or kind", got)
	}
	if !*got.RequiresKey || *got.Exclusive {
		t.Errorf("ToDTO() requiresKey = %v, exclusive = %v, want true, false", *got.RequiresKey, *got.Exclusive)
	}
	wantParams := []*models.DomainExtensionParam{
		{Name: new("apiKey"), Type: models.DomainExtensionParamTypeString, Secret: true},
		{Name: new("siteKey"), Type: models.DomainExtensionParamTypeString, Public: true},
		{Name: new("level"), Type: models.DomainExtensionParamTypeNumber, Default: "0.5", Min: new(0.0), Max: new(1.0)},
	}
	if !reflect.DeepEqual(got.Params, wantParams) {
		t.Errorf("ToDTO() params = %v, want %v", got.Params, wantParams)
	}
}

func TestValidateDomainExtensionSet(t *testing.T) {
	scanner := func(id models.DomainExtensionID) *DomainExtension {
		return &DomainExtension{ID: id, Kind: models.DomainExtensionKindCommentScanner}
	}
	captcha := func(id models.DomainExtensionID) *DomainExtension {
		return &DomainExtension{ID: id, Kind: models.DomainExtensionKindCaptcha}
	}
	tests := []struct {
		name    string
		exts    []*DomainExtension
		wantErr string
	}{
		{"none             ", nil, ""},
		{"several scanners ", []*DomainExtension{scanner("a"), scanner("b"), scanner("c")}, ""},
		{"one exclusive    ", []*DomainExtension{scanner("a"), captcha("x"), scanner("b")}, ""},
		{"two exclusive    ", []*DomainExtension{captcha("x"), scanner("a"), captcha("y")}, `extensions "x" and "y" are both of kind "captcha"`},
		{"duplicate        ", []*DomainExtension{scanner("a"), scanner("a")}, `extension "a" is listed more than once`},
		{"duplicate captcha", []*DomainExtension{captcha("x"), captcha("x")}, `extension "x" is listed more than once`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateDomainExtensionSet(tt.exts)
			if tt.wantErr == "" && err != nil {
				t.Errorf("ValidateDomainExtensionSet() = %v, want no error", err)
			} else if tt.wantErr != "" && (err == nil || !strings.Contains(err.Error(), tt.wantErr)) {
				t.Errorf("ValidateDomainExtensionSet() = %v, want an error containing %q", err, tt.wantErr)
			}
		})
	}
}
