package data

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
)

// DomainExtensionMask is what replaces the value of a secret parameter whenever an extension's configuration is
// returned. Sending it back unchanged keeps the stored value
const DomainExtensionMask = "********"

// MaxDomainExtensionConfigLength is the maximum length of an extension's configuration, as stored in the database
const MaxDomainExtensionConfigLength = 4096

// exclusiveDomainExtensionKinds is a set of extension kinds of which at most one extension can be enabled for a domain
var exclusiveDomainExtensionKinds = map[models.DomainExtensionKind]bool{
	models.DomainExtensionKindCaptcha: true,
}

// DomainExtensions is the catalogue of known domain extensions. It is read-only: which of them are available on this
// instance is up to the domain extension registry
var DomainExtensions = map[models.DomainExtensionID]*DomainExtension{
	models.DomainExtensionIDAkismet: {
		ID:          models.DomainExtensionIDAkismet,
		Name:        "Akismet",
		Kind:        models.DomainExtensionKindCommentScanner,
		KeyRequired: true,
		Params:      []DomainExtensionParam{paramAPIKey},
	},
	models.DomainExtensionIDPerspective: {
		ID:          models.DomainExtensionIDPerspective,
		Name:        "Perspective",
		Kind:        models.DomainExtensionKindCommentScanner,
		KeyRequired: true,
		Params: []DomainExtensionParam{
			paramAPIKey,
			perspectiveThreshold("toxicity"),
			perspectiveThreshold("severeToxicity"),
			perspectiveThreshold("identityAttack"),
			perspectiveThreshold("insult"),
			perspectiveThreshold("profanity"),
			perspectiveThreshold("threat"),
		},
	},
	models.DomainExtensionIDAPILayerDotSpamChecker: {
		ID:          models.DomainExtensionIDAPILayerDotSpamChecker,
		Name:        "APILayer SpamChecker",
		Kind:        models.DomainExtensionKindCommentScanner,
		KeyRequired: true,
		Params: []DomainExtensionParam{
			paramAPIKey,
			{Name: "threshold", Type: models.DomainExtensionParamTypeNumber, Default: "5", Min: new(1.0), Max: new(10.0)},
		},
	},
	models.DomainExtensionIDComentarioDotPow: {
		ID:   models.DomainExtensionIDComentarioDotPow,
		Name: "Proof of work",
		Kind: models.DomainExtensionKindCaptcha,
		Params: []DomainExtensionParam{
			{
				Name:    "maxNumber",
				Type:    models.DomainExtensionParamTypeInteger,
				Default: strconv.Itoa(CaptchaPowMaxNumberDefault),
				Min:     new(float64(CaptchaPowMaxNumberMin)),
				Max:     new(float64(CaptchaPowMaxNumberMax)),
			},
		},
	},
	models.DomainExtensionIDCloudflareDotTurnstile: {
		ID:          models.DomainExtensionIDCloudflareDotTurnstile,
		Name:        "Cloudflare Turnstile",
		Kind:        models.DomainExtensionKindCaptcha,
		KeyRequired: true,
		Params:      []DomainExtensionParam{paramSiteKey, paramSecret},
	},
	models.DomainExtensionIDHcaptcha: {
		ID:          models.DomainExtensionIDHcaptcha,
		Name:        "hCaptcha",
		Kind:        models.DomainExtensionKindCaptcha,
		KeyRequired: true,
		Params:      []DomainExtensionParam{paramSiteKey, paramSecret},
	},
	models.DomainExtensionIDGoogleDotRecaptcha2: {
		ID:          models.DomainExtensionIDGoogleDotRecaptcha2,
		Name:        "Google reCAPTCHA v2",
		Kind:        models.DomainExtensionKindCaptcha,
		KeyRequired: true,
		Params:      []DomainExtensionParam{paramSiteKey, paramSecret},
	},
	models.DomainExtensionIDGoogleDotRecaptcha3: {
		ID:          models.DomainExtensionIDGoogleDotRecaptcha3,
		Name:        "Google reCAPTCHA v3",
		Kind:        models.DomainExtensionKindCaptcha,
		KeyRequired: true,
		Params: []DomainExtensionParam{
			paramSiteKey,
			paramSecret,
			{Name: "minScore", Type: models.DomainExtensionParamTypeNumber, Default: "0.5", Min: new(0.0), Max: new(1.0)},
		},
	},
}

// paramAPIKey is the domain-level API key parameter, which takes precedence over the instance-level key
var paramAPIKey = DomainExtensionParam{Name: "apiKey", Type: models.DomainExtensionParamTypeString, Secret: true}

// paramSiteKey is the domain-level site key of a CAPTCHA provider, which, together with paramSecret, takes precedence
// over the instance-level key and secret. The embedded comments need it to render the challenge
var paramSiteKey = DomainExtensionParam{Name: "siteKey", Type: models.DomainExtensionParamTypeString, Public: true, KeyPart: true}

// paramSecret is the domain-level secret of a CAPTCHA provider, used to verify the solutions
var paramSecret = DomainExtensionParam{Name: "secret", Type: models.DomainExtensionParamTypeString, Secret: true, KeyPart: true}

// perspectiveThreshold returns a Perspective attribute threshold parameter with the given name
func perspectiveThreshold(name string) DomainExtensionParam {
	return DomainExtensionParam{Name: name, Type: models.DomainExtensionParamTypeNumber, Default: "0.5", Min: new(0.0), Max: new(1.0)}
}

//----------------------------------------------------------------------------------------------------------------------

// DomainExtensionParam describes a parameter accepted by a domain extension's configuration
type DomainExtensionParam struct {
	Name    string                          // Parameter name, i.e. the key in a key=value line
	Type    models.DomainExtensionParamType // Value type
	Default string                          // Default value. Empty means none: the parameter is commented out in the default configuration
	Secret  bool                            // Whether the value is a secret, masked whenever the configuration is returned
	Public  bool                            // Whether the value may be disclosed to the embedded comments
	KeyPart bool                            // Whether the value is part of the key overriding the instance-level one: all key parts must be set together, and can only be omitted if the instance provides a key
	Min     *float64                        // Optional minimum value of a number or integer parameter
	Max     *float64                        // Optional maximum value of a number or integer parameter
}

// ToDTO converts this model into an API model
func (p *DomainExtensionParam) ToDTO() *models.DomainExtensionParam {
	return &models.DomainExtensionParam{
		Name:    new(p.Name),
		Type:    p.Type,
		Default: p.Default,
		Secret:  p.Secret,
		Public:  p.Public,
		Min:     p.Min,
		Max:     p.Max,
	}
}

// Validate checks the given (non-empty) value is valid for the parameter
func (p *DomainExtensionParam) Validate(value string) error {
	switch p.Type {
	case models.DomainExtensionParamTypeString:
		return nil

	case models.DomainExtensionParamTypeNumber:
		f, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
			return fmt.Errorf("%s: %q is not a number", p.Name, value)
		}
		return p.validateRange(f)

	case models.DomainExtensionParamTypeInteger:
		i, err := strconv.ParseInt(value, 10, 64)
		if err != nil {
			return fmt.Errorf("%s: %q is not an integer", p.Name, value)
		}
		return p.validateRange(float64(i))
	}
	return fmt.Errorf("%s: unknown parameter type %q", p.Name, p.Type)
}

// validateRange checks the given numeric value is within the parameter's limits
func (p *DomainExtensionParam) validateRange(f float64) error {
	num := func(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }
	switch {
	case p.Min != nil && f < *p.Min:
		return fmt.Errorf("%s: %s is less than %s", p.Name, num(f), num(*p.Min))
	case p.Max != nil && f > *p.Max:
		return fmt.Errorf("%s: %s is greater than %s", p.Name, num(f), num(*p.Max))
	}
	return nil
}

//----------------------------------------------------------------------------------------------------------------------

// DomainExtension represents a domain extension: either an entry of the catalogue, or an extension configured for a
// specific domain
type DomainExtension struct {
	ID          models.DomainExtensionID   // Extension ID
	Name        string                     // Extension display name
	Kind        models.DomainExtensionKind // Extension kind
	Config      string                     // Extension configuration, linebreak-separated list of key=value pairs
	KeyRequired bool                       // Whether the extension requires an API key to be usable
	KeyProvided bool                       // Whether an API key is globally provided for the extension
	Params      []DomainExtensionParam     // Parameters the configuration accepts
}

// configLine is a parsed line of an extension configuration
type configLine struct {
	raw    string // The line as it is
	keyRaw string // Part of the line before the "=", untrimmed. Empty if the line isn't a key=value pair
	key    string // Trimmed key, empty if the line isn't a key=value pair
	value  string // Trimmed value
}

// parseConfigLines splits the given configuration into lines, parsing key=value pairs. Comments, empty lines, and lines
// with no "=" yield no key
func parseConfigLines(config string) []configLine {
	var res []configLine
	for raw := range strings.SplitSeq(config, "\n") {
		l := configLine{raw: raw}
		if t := strings.TrimSpace(raw); t != "" && !strings.HasPrefix(t, "#") {
			if k, v, ok := strings.Cut(raw, "="); ok {
				l.keyRaw = k
				l.key = strings.TrimSpace(k)
				l.value = strings.TrimSpace(v)
			}
		}
		res = append(res, l)
	}
	return res
}

// joinConfigLines joins the raw configuration lines back
func joinConfigLines(lines []configLine) string {
	s := make([]string, len(lines))
	for i, l := range lines {
		s[i] = l.raw
	}
	return strings.Join(s, "\n")
}

// CloneWithClearance returns a clone of the extension with a limited set of properties, depending on the specified
// authorisations. The configuration may hold API keys and other secrets, so only a superuser or a domain owner gets it,
// and even then with the secret values masked
func (de *DomainExtension) CloneWithClearance(isSuperuser, isOwner bool) *DomainExtension {
	c := *de
	if isSuperuser || isOwner {
		c.Config = de.MaskSecrets()
	} else {
		c.Config = ""
	}
	return &c
}

// ConfigParams returns the extension configuration parsed into a parameter map
func (de *DomainExtension) ConfigParams() map[string]string {
	params := make(map[string]string)
	for _, l := range parseConfigLines(de.Config) {
		if l.key != "" {
			params[l.key] = l.value
		}
	}
	return params
}

// DefaultConfig returns the extension's default configuration, which lists every parameter with its default value, or
// commented out if it has none
func (de *DomainExtension) DefaultConfig() string {
	lines := make([]string, len(de.Params))
	for i, p := range de.Params {
		if p.Default == "" {
			lines[i] = "#" + p.Name + "=..."
		} else {
			lines[i] = p.Name + "=" + p.Default
		}
	}
	return strings.Join(lines, "\n")
}

// Exclusive returns whether at most one extension of this extension's kind can be enabled for a domain
func (de *DomainExtension) Exclusive() bool {
	return exclusiveDomainExtensionKinds[de.Kind]
}

// HasDefaultConfig returns whether the extension has a configuration matching the default
func (de *DomainExtension) HasDefaultConfig() bool {
	return strings.TrimSpace(de.Config) == de.DefaultConfig()
}

// MaskSecrets returns the configuration with the value of every secret parameter replaced with DomainExtensionMask
func (de *DomainExtension) MaskSecrets() string {
	lines := parseConfigLines(de.Config)
	for i, l := range lines {
		if l.value != "" {
			if p := de.param(l.key); p != nil && p.Secret {
				lines[i].raw = l.keyRaw + "=" + DomainExtensionMask
			}
		}
	}
	return joinConfigLines(lines)
}

// ToDTO converts this model into an API model
func (de *DomainExtension) ToDTO() *models.DomainExtension {
	params := make([]*models.DomainExtensionParam, len(de.Params))
	for i := range de.Params {
		params[i] = de.Params[i].ToDTO()
	}
	return &models.DomainExtension{
		ID:          de.ID,
		Name:        de.Name,
		Kind:        de.Kind,
		Exclusive:   new(de.Exclusive()),
		Config:      de.Config,
		RequiresKey: new(de.KeyRequired && !de.KeyProvided),
		Params:      params,
	}
}

// UnmaskSecrets replaces every masked secret value in the configuration with the corresponding value from the stored
// extension, which can be nil if there's none. A masked value with nothing stored to replace it with is an error
func (de *DomainExtension) UnmaskSecrets(stored *DomainExtension) error {
	var storedParams map[string]string
	if stored != nil {
		storedParams = stored.ConfigParams()
	}
	lines := parseConfigLines(de.Config)
	for i, l := range lines {
		if l.value == DomainExtensionMask {
			if p := de.param(l.key); p != nil && p.Secret {
				v := storedParams[l.key]
				if v == "" || v == DomainExtensionMask {
					return fmt.Errorf("%s: the value is hidden and there is no stored value to keep: enter it again", l.key)
				}
				lines[i].raw = l.keyRaw + "=" + v
			}
		}
	}
	de.Config = joinConfigLines(lines)
	return nil
}

// ValidateConfig checks the extension's configuration: every line must be empty, a comment, or a key=value pair, with
// a known, non-repeated key and a valid value. An empty value leaves the parameter unset
func (de *DomainExtension) ValidateConfig() error {
	if len(de.Config) > MaxDomainExtensionConfigLength {
		return fmt.Errorf("configuration is longer than %d characters", MaxDomainExtensionConfigLength)
	}
	seen := make(map[string]bool)
	for i, l := range parseConfigLines(de.Config) {
		t := strings.TrimSpace(l.raw)
		switch {
		case t == "" || strings.HasPrefix(t, "#"):
			continue
		case l.keyRaw == "" && !strings.Contains(l.raw, "="):
			return fmt.Errorf("line %d: expected key=value", i+1)
		case l.key == "":
			return fmt.Errorf("line %d: missing key", i+1)
		case seen[l.key]:
			return fmt.Errorf("%s: specified more than once", l.key)
		}
		seen[l.key] = true
		p := de.param(l.key)
		if p == nil {
			return fmt.Errorf("%s: unknown parameter", l.key)
		}
		if l.value != "" {
			if err := p.Validate(l.value); err != nil {
				return err
			}
		}
	}
	return de.validateKeyParts()
}

// validateKeyParts checks the parameters making up the extension's key are either all set, or, if the instance
// provides a key, all unset
func (de *DomainExtension) validateKeyParts() error {
	params := de.ConfigParams()
	var set, unset []string
	for _, p := range de.Params {
		if p.KeyPart {
			if params[p.Name] != "" {
				set = append(set, p.Name)
			} else {
				unset = append(unset, p.Name)
			}
		}
	}
	switch {
	case len(unset) == 0:
		return nil
	case len(set) > 0:
		return fmt.Errorf("%s: must be set together with %s", strings.Join(unset, ", "), strings.Join(set, ", "))
	case de.KeyRequired && !de.KeyProvided:
		return fmt.Errorf("%s: must be set, as no key is configured for the extension on this instance", strings.Join(unset, ", "))
	}
	return nil
}

// param returns the parameter with the given name, or nil if there's no such parameter
func (de *DomainExtension) param(name string) *DomainExtensionParam {
	for i := range de.Params {
		if de.Params[i].Name == name {
			return &de.Params[i]
		}
	}
	return nil
}

// ValidateDomainExtensionSet checks the given set of extensions can be enabled for a domain together: no extension is
// listed twice, and there's at most one extension of each exclusive kind
func ValidateDomainExtensionSet(exts []*DomainExtension) error {
	ids := make(map[models.DomainExtensionID]bool)
	kinds := make(map[models.DomainExtensionKind]models.DomainExtensionID)
	for _, de := range exts {
		if ids[de.ID] {
			return fmt.Errorf("extension %q is listed more than once", de.ID)
		}
		ids[de.ID] = true
		if de.Exclusive() {
			if other, ok := kinds[de.Kind]; ok {
				return fmt.Errorf("extensions %q and %q are both of kind %q, of which only one can be enabled", other, de.ID, de.Kind)
			}
			kinds[de.Kind] = de.ID
		}
	}
	return nil
}

//----------------------------------------------------------------------------------------------------------------------

// DomainExtensionConfig represents a domain extension configured for a specific domain
type DomainExtensionConfig struct {
	DomainID    uuid.UUID                `db:"domain_id"`    // Reference to the domain
	ExtensionID models.DomainExtensionID `db:"extension_id"` // Extension ID
	Config      string                   `db:"config"`       // Extension configuration parameters
}
