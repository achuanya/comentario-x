package svc

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// CaptchaAction is an action that can be protected by a CAPTCHA challenge
type CaptchaAction = models.CaptchaAction

const (
	CaptchaActionUnregisteredComment = models.CaptchaActionUnregisteredComment // Submitting a comment without registration (domain only)
	CaptchaActionSignup              = models.CaptchaActionSignup              // Signing up locally
	CaptchaActionPasswordReset       = models.CaptchaActionPasswordReset       // Requesting a password reset email (Administration UI only)
	CaptchaActionLogin               = models.CaptchaActionLogin               // Logging in locally, once the account has had a number of failed attempts
)

// captchaActionItem binds a protectable action to the config item that tells whether it's protected
type captchaActionItem struct {
	action CaptchaAction
	key    data.DynConfigItemKey
}

// domainCaptchaActions lists the actions a domain can protect, each with the domain config item that tells whether it
// does, in the order they're reported in
var domainCaptchaActions = []captchaActionItem{
	{CaptchaActionUnregisteredComment, data.DomainConfigKeyCaptchaUnregistered},
	{CaptchaActionSignup, data.DomainConfigKeyCaptchaSignup},
}

// instanceCaptchaActions lists the actions the Administration UI can protect, each with the instance config item that
// tells whether it does, in the order they're reported in
var instanceCaptchaActions = []captchaActionItem{
	{CaptchaActionSignup, data.ConfigKeyAuthCaptchaSignup},
	{CaptchaActionPasswordReset, data.ConfigKeyAuthCaptchaPasswordReset},
}

// captchaActionKey returns the config item that tells whether the given action is protected, looking it up in the
// given list. Login isn't among them: it's protected depending on the account, see CaptchaService.VerifyLogin
func captchaActionKey(items []captchaActionItem, action CaptchaAction) (data.DynConfigItemKey, error) {
	for _, a := range items {
		if a.action == action {
			return a.key, nil
		}
	}
	return "", fmt.Errorf("unknown CAPTCHA action %q", action)
}

// maxCaptchaTokenLength is the maximum length of a CAPTCHA solution accepted in the request header
const maxCaptchaTokenLength = 4096

// ErrCaptchaRequired is returned when an action requires a CAPTCHA solution, but the request carries none
var ErrCaptchaRequired = errors.New("CAPTCHA solution is required")

// ErrCaptchaNoChallenge is returned when a challenge is requested for an action that doesn't need one, or one the
// CAPTCHA provider in effect doesn't issue
var ErrCaptchaNoChallenge = errors.New("CAPTCHA challenge is not available")

// ErrCaptchaUnavailable is returned (wrapped) when a solution can't be verified because the provider can't be reached,
// answers with an error, or isn't properly configured
var ErrCaptchaUnavailable = errors.New("CAPTCHA provider is unavailable")

// captchaUnavailable returns an error wrapping ErrCaptchaUnavailable with the given reason
func captchaUnavailable(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrCaptchaUnavailable, fmt.Sprintf(format, args...))
}

// CaptchaFailedError is returned when the CAPTCHA solution carried by a request is wrong
type CaptchaFailedError struct {
	Reason string // Why the solution was refused, for logging and auditing
}

func (e *CaptchaFailedError) Error() string {
	return "CAPTCHA verification failed: " + e.Reason
}

// captchaFailed returns a new CaptchaFailedError with the given reason
func captchaFailed(format string, args ...any) error {
	return &CaptchaFailedError{Reason: fmt.Sprintf(format, args...)}
}

// CaptchaPolicy describes the CAPTCHA protecting an action
type CaptchaPolicy struct {
	Provider string            // Provider ID, as reported to the clients
	SiteKey  string            // Provider's site key, if it needs one
	provider captchaProvider   // The provider itself
	secret   string            // Provider's secret, if it needs one
	params   map[string]string // Parameters of the domain extension enabling the provider, nil for the Administration UI
}

// usable returns whether the policy's provider can verify solutions, i.e. it either needs no secret or has one
func (p *CaptchaPolicy) usable() bool {
	_, isPow := p.provider.(*powProvider)
	return isPow || p.secret != ""
}

// ErrCaptchaNotE2e is returned when the CAPTCHA settings for e2e testing are changed outside the e2e mode
var ErrCaptchaNotE2e = errors.New("CAPTCHA e2e settings can only be changed in the e2e mode")

// CaptchaE2e is the part of the CaptchaService used for e2e testing, kept off the CaptchaService interface: reach it
// with a type assertion on Services.CaptchaService(). Its settings can only be changed in the e2e mode
type CaptchaE2e interface {
	// E2eSetup overrides the proof-of-work difficulty (0 to use the configured one), the token accepted as a solution
	// of any proof-of-work challenge, and the URL the solutions of the other providers are verified at. A nil value
	// leaves the corresponding setting unchanged. Returns ErrCaptchaNotE2e outside the e2e mode
	E2eSetup(maxNumber *int, passToken, verifyURL *string) error
	// E2eState returns the settings E2eSetup overrides, as they currently are
	E2eState() (maxNumber int, passToken, verifyURL string)
}

// captchaService implements the e2e part, too
var _ CaptchaE2e = (*captchaService)(nil)

// CaptchaService checks that the actions a bot could perform without an account are performed by a human, or at least
// at a cost. A nil domain everywhere stands for the Administration UI, whose CAPTCHA is set up in the instance config
type CaptchaService interface {
	// Init the service, registering the CAPTCHA extensions with the given registry
	Init(reg DomainExtensionRegistry) error
	// Challenge issues a proof-of-work challenge for the given action on the given domain. Returns
	// ErrCaptchaNoChallenge if the action isn't protected, or not with proof of work
	Challenge(domain *data.Domain, action CaptchaAction) (*models.CaptchaChallenge, error)
	// Info returns the CAPTCHA in effect on the given domain, or nil if no action requires one, or its provider has no
	// key to verify solutions with. Login is never listed among the actions, as whether it requires a CAPTCHA depends
	// on the account
	Info(domain *data.Domain) (*exmodels.CaptchaInfo, error)
	// ValidateInstanceProvider checks the provider with the given ID can protect the Administration UI
	ValidateInstanceProvider(id string) error
	// Verify checks the CAPTCHA solution carried by the given request, if the given action on the given domain requires
	// one. It returns the policy in effect (nil if there's none), and ErrCaptchaRequired if the request carries no
	// solution, a *CaptchaFailedError if the solution is wrong, an error wrapping ErrCaptchaUnavailable if it can't be
	// verified, or any other error that occurred. Login depends on the account, so it's refused here: see VerifyLogin
	Verify(r *http.Request, domain *data.Domain, action CaptchaAction) (*CaptchaPolicy, error)
	// VerifyLogin checks the CAPTCHA solution carried by the given request logging in to the given domain with an
	// account that has had the given number of failed login attempts in a row, if that requires one. The threshold is
	// instance-wide, as is the account and its failure count: an account past it needs a CAPTCHA wherever it logs in,
	// with proof of work where there's no usable provider. It returns the same as Verify
	VerifyLogin(r *http.Request, domain *data.Domain, failedAttempts int) (*CaptchaPolicy, error)
}

// captchaVerification is everything a provider needs to verify a solution
type captchaVerification struct {
	Token    string            // The solution
	Action   CaptchaAction     // Action being performed
	DomainID *uuid.UUID        // Domain the action is performed on, nil for the Administration UI
	RemoteIP string            // IP address of the client
	Hosts    []string          // Hostnames the challenge may have been solved on, nil for any
	SiteKey  string            // Provider's site key, if it needs one
	Secret   string            // Provider's secret, if it needs one
	Params   map[string]string // Parameters of the domain extension enabling the provider, nil for the Administration UI
}

// captchaProvider verifies solutions of CAPTCHA challenges
type captchaProvider interface {
	// ExtensionID returns the ID of the domain extension that enables the provider
	ExtensionID() models.DomainExtensionID
	// ID returns the provider ID, as reported to the clients
	ID() string
	// InstanceKey returns the site key and the secret configured for the provider at the instance level, and whether
	// the provider is usable with them, i.e. without a key of its own
	InstanceKey() (siteKey, secret string, usable bool)
	// Verify checks the given solution, returning a *CaptchaFailedError if it's wrong, and an error wrapping
	// ErrCaptchaUnavailable if it can't be verified
	Verify(v *captchaVerification) error
}

//----------------------------------------------------------------------------------------------------------------------

// captchaService is a blueprint CaptchaService implementation. Its providers are only registered on initialisation
type captchaService struct {
	providers  map[models.DomainExtensionID]captchaProvider // Available providers, by the ID of the extension enabling each
	byID       map[string]captchaProvider                   // Available providers, by provider ID
	pow        *powProvider                                 // The proof-of-work provider, nil if it's disabled
	siteverify []*siteverifyProvider                        // The available providers verifying solutions remotely
}

// newCaptchaService returns a new captchaService with no providers
func newCaptchaService() *captchaService {
	return &captchaService{
		providers: make(map[models.DomainExtensionID]captchaProvider),
		byID:      make(map[string]captchaProvider),
	}
}

func (svc *captchaService) Init(reg DomainExtensionRegistry) error {
	ext := &config.SecretsConfig.Extensions

	// Proof of work, unless disabled
	if !ext.Pow.Disable {
		p := newPowProvider(powKey(config.SecretsConfig.SigningKey()), spendPowChallenge)
		if err := svc.register(reg, p, false); err != nil {
			return err
		}
		svc.pow = p
	}

	// Providers verifying solutions remotely, unless disabled
	for _, p := range []*siteverifyProvider{
		newTurnstileProvider(&ext.Turnstile),
		newHCaptchaProvider(&ext.HCaptcha),
		newRecaptcha2Provider(&ext.Recaptcha2),
		newRecaptcha3Provider(&ext.Recaptcha3),
	} {
		if !p.key.Disable {
			_, _, usable := p.InstanceKey()
			if err := svc.register(reg, p, usable); err != nil {
				return err
			}
			svc.siteverify = append(svc.siteverify, p)
		}
	}
	return nil
}

func (svc *captchaService) Challenge(domain *data.Domain, action CaptchaAction) (*models.CaptchaChallenge, error) {
	// Only issue a challenge if the action is protected with proof of work
	p, err := svc.policy(domain, action)
	if errors.Is(err, ErrCaptchaUnavailable) {
		return nil, ErrCaptchaNoChallenge
	} else if err != nil {
		return nil, err
	} else if p == nil || svc.pow == nil || p.provider != captchaProvider(svc.pow) {
		return nil, ErrCaptchaNoChallenge
	}
	return svc.pow.Challenge(domainIDOf(domain), action, svc.powMaxNumber(domain, p))
}

func (svc *captchaService) E2eSetup(maxNumber *int, passToken, verifyURL *string) error {
	// Refuse outside the e2e mode: the pass token and the verification URL would let anyone past the CAPTCHA
	if !config.ServerConfig.Dev.E2e {
		return ErrCaptchaNotE2e
	}
	if svc.pow != nil {
		svc.pow.setup(maxNumber, passToken)
	}
	if verifyURL != nil {
		for _, p := range svc.siteverify {
			p.setVerifyURL(*verifyURL)
		}
	}
	return nil
}

func (svc *captchaService) E2eState() (maxNumber int, passToken, verifyURL string) {
	if svc.pow != nil {
		maxNumber, passToken = svc.pow.state()
	}
	// E2eSetup sets the same URL on all providers
	if len(svc.siteverify) > 0 {
		verifyURL = svc.siteverify[0].getVerifyURL()
	}
	return
}

func (svc *captchaService) Info(domain *data.Domain) (*exmodels.CaptchaInfo, error) {
	// Find the provider in effect
	p, err := svc.providerPolicy(domain)
	if domain == nil && errors.Is(err, ErrCaptchaUnavailable) {
		// A misconfigured Administration UI provider mustn't break the configuration for the UI: the protected requests
		// will fail regardless
		logger.Warningf("CAPTCHA for the Administration UI is unavailable: %v", err)
		return nil, nil
	} else if err != nil || p == nil {
		return nil, err
	} else if !p.usable() {
		// Same for a domain whose provider has no key, e.g. one relying on the instance's that has since been removed
		// from the secrets: the clients couldn't render a challenge, and Verify() won't ask for a solution anyway
		logger.Warningf("CAPTCHA for domain %s is unavailable: %s has no site key and secret configured", domainIDOf(domain), p.Provider)
		return nil, nil
	}

	// Collect the protected actions
	var actions []string
	for _, a := range svc.actionItems(domain) {
		if svc.isProtected(domain, a.key) {
			actions = append(actions, string(a.action))
		}
	}
	if len(actions) == 0 {
		return nil, nil
	}
	return &exmodels.CaptchaInfo{Provider: p.Provider, SiteKey: p.SiteKey, Actions: actions}, nil
}

// policy returns the policy protecting the given action on the given domain, or nil if the action isn't protected.
// Login counts as protected when any account may need to solve a CAPTCHA to log in, so that a challenge can be issued
// to a client that doesn't know the account's failure count; it falls back to proof of work when the domain, or the
// Administration UI, has no usable provider. Otherwise, for the Administration UI, an error wrapping
// ErrCaptchaUnavailable means the configured provider isn't usable
func (svc *captchaService) policy(domain *data.Domain, action CaptchaAction) (*CaptchaPolicy, error) {
	// Check the action is protected
	if action == CaptchaActionLogin {
		if svc.loginAfterFailures() <= 0 {
			return nil, nil
		}
		return svc.loginPolicy(domain)
	} else if key, err := captchaActionKey(svc.actionItems(domain), action); err != nil {
		return nil, err
	} else if !svc.isProtected(domain, key) {
		return nil, nil
	}

	// Find the provider in effect
	return svc.providerPolicy(domain)
}

func (svc *captchaService) ValidateInstanceProvider(id string) error {
	if id == data.CaptchaProviderNone {
		return nil
	}
	if p, ok := svc.byID[id]; !ok {
		return fmt.Errorf("CAPTCHA provider %q is not available on this instance", id)
	} else if _, _, usable := p.InstanceKey(); !usable {
		return fmt.Errorf("CAPTCHA provider %q has no site key and secret configured on this instance", id)
	}
	return nil
}

func (svc *captchaService) Verify(r *http.Request, domain *data.Domain, action CaptchaAction) (*CaptchaPolicy, error) {
	// Login is only protected for some accounts
	if action == CaptchaActionLogin {
		return nil, errors.New("captchaService.Verify: login must be verified with VerifyLogin")
	}

	// Find the policy protecting the action, if any
	p, err := svc.policy(domain, action)
	if err != nil || p == nil {
		return nil, err
	}
	return svc.verify(r, domain, action, p)
}

func (svc *captchaService) VerifyLogin(r *http.Request, domain *data.Domain, failedAttempts int) (*CaptchaPolicy, error) {
	// Only challenge an account that has had enough failed attempts
	if n := svc.loginAfterFailures(); n <= 0 || failedAttempts < n {
		return nil, nil
	}

	// Find the policy protecting logging in there, if any
	p, err := svc.loginPolicy(domain)
	if err != nil || p == nil {
		return nil, err
	}
	return svc.verify(r, domain, CaptchaActionLogin, p)
}

// verify checks the CAPTCHA solution carried by the given request performing the given action on the given domain,
// protected by the given policy. See Verify for what it returns
func (svc *captchaService) verify(r *http.Request, domain *data.Domain, action CaptchaAction, p *CaptchaPolicy) (*CaptchaPolicy, error) {

	// Don't ask for a solution when the provider can't verify it: clients couldn't render its challenge without a key
	if !p.usable() {
		return p, captchaUnavailable("%s: no site key and secret configured", p.Provider)
	}

	// Check there's a solution
	token := r.Header.Get(util.HeaderCaptcha)
	switch {
	case token == "":
		return p, ErrCaptchaRequired
	case len(token) > maxCaptchaTokenLength:
		return p, captchaFailed("solution is too long")
	}

	// Verify it
	err := p.provider.Verify(&captchaVerification{
		Token:    token,
		Action:   action,
		DomainID: domainIDOf(domain),
		RemoteIP: util.UserIP(r),
		Hosts:    captchaHosts(domain),
		SiteKey:  p.SiteKey,
		Secret:   p.secret,
		Params:   p.params,
	})
	if err != nil {
		logger.Debugf("captchaService.Verify(%s, %q): %v", domainIDOf(domain), action, err)
		return p, err
	}
	return p, nil
}

// actionItems returns the actions the given domain, or the Administration UI if it's nil, can protect
func (svc *captchaService) actionItems(domain *data.Domain) []captchaActionItem {
	if domain == nil {
		return instanceCaptchaActions
	}
	return domainCaptchaActions
}

// isProtected returns whether the config item with the given key says an action is protected on the given domain, or
// in the Administration UI if it's nil
func (svc *captchaService) isProtected(domain *data.Domain, key data.DynConfigItemKey) bool {
	if domain == nil {
		return Services.DynConfigService().GetBool(key)
	}
	return Services.DomainConfigService(nil).GetBool(&domain.ID, key)
}

// loginAfterFailures returns the number of failed login attempts after which logging in anywhere requires a CAPTCHA, 0
// if it never does
func (svc *captchaService) loginAfterFailures() int {
	return Services.DynConfigService().GetInt(data.ConfigKeyAuthCaptchaLoginAfterFailures)
}

// loginPolicy returns the policy protecting logging in to the given domain, or the Administration UI if it's nil, for
// an account past the login threshold. That's the provider in effect there, if it's usable. Otherwise it's proof of
// work, as the failed attempts are counted per account: a realm without a CAPTCHA mustn't let anyone keep guessing the
// password of an account that's protected elsewhere. Returns nil if proof of work is disabled too
func (svc *captchaService) loginPolicy(domain *data.Domain) (*CaptchaPolicy, error) {
	p, err := svc.providerPolicy(domain)
	switch {
	case err != nil && !errors.Is(err, ErrCaptchaUnavailable):
		return nil, err
	case err == nil && p != nil && p.usable():
		return p, nil
	case svc.pow == nil:
		// Nothing to fall back on
		if p != nil || err != nil {
			logger.Warningf("CAPTCHA for logging in is unavailable, and proof of work is disabled: %v", err)
		}
		return nil, nil
	}
	return &CaptchaPolicy{Provider: svc.pow.ID(), provider: svc.pow}, nil
}

// powMaxNumber returns the difficulty of the proof-of-work challenges issued for the given domain, or the
// Administration UI if it's nil, under the given policy
func (svc *captchaService) powMaxNumber(domain *data.Domain, p *CaptchaPolicy) int {
	// The Administration UI's difficulty also applies where proof of work is only a fallback, with no extension params
	if domain == nil || p.params == nil {
		return Services.DynConfigService().GetInt(data.ConfigKeyAuthCaptchaPowMaxNumber)
	}
	// The extension's validation ensures the value is in range, but the configuration may predate the check
	if i, err := strconv.Atoi(p.params[paramNamePowMaxNumber]); err == nil {
		return min(max(i, data.CaptchaPowMaxNumberMin), data.CaptchaPowMaxNumberMax)
	}
	return data.CaptchaPowMaxNumberDefault
}

// providerPolicy returns the policy of the CAPTCHA provider in effect on the given domain, or in the Administration UI
// if it's nil, regardless of the action, or nil if there's no provider. For the Administration UI, an error wrapping
// ErrCaptchaUnavailable means the configured provider isn't usable
func (svc *captchaService) providerPolicy(domain *data.Domain) (*CaptchaPolicy, error) {
	if domain == nil {
		return svc.instanceProviderPolicy()
	}
	return svc.domainProviderPolicy(&domain.ID)
}

// domainProviderPolicy returns the policy of the CAPTCHA provider enabled for the given domain, or nil if there's none
func (svc *captchaService) domainProviderPolicy(domainID *uuid.UUID) (*CaptchaPolicy, error) {
	// Find the provider enabled for the domain
	prov, ext, err := svc.domainProvider(domainID)
	if err != nil || prov == nil {
		return nil, err
	}

	// The domain's own key, if any, takes precedence over the instance's: the extension's validation ensures both
	// parts of the key are set together
	params := ext.ConfigParams()
	siteKey, secret, _ := prov.InstanceKey()
	if params[paramNameSiteKey] != "" {
		siteKey, secret = params[paramNameSiteKey], params[paramNameSecret]
	}
	return &CaptchaPolicy{Provider: prov.ID(), SiteKey: siteKey, provider: prov, secret: secret, params: params}, nil
}

// domainProvider returns the CAPTCHA provider enabled for the given domain, along with the extension enabling it, or
// nils if the domain has none
func (svc *captchaService) domainProvider(domainID *uuid.UUID) (captchaProvider, *data.DomainExtension, error) {
	exts, err := Services.DomainService(nil).ListDomainExtensions(domainID)
	if err != nil {
		return nil, nil, err
	}
	for _, ext := range exts {
		if p, ok := svc.providers[ext.ID]; ok {
			return p, ext, nil
		}
	}
	return nil, nil, nil
}

// instanceProviderPolicy returns the policy of the CAPTCHA provider configured for the Administration UI, or nil if
// there's none
func (svc *captchaService) instanceProviderPolicy() (*CaptchaPolicy, error) {
	// Check a provider is configured
	id := Services.DynConfigService().GetString(data.ConfigKeyAuthCaptchaProvider)
	if id == "" || id == data.CaptchaProviderNone {
		return nil, nil
	}

	// Find the provider. It's only possible to configure an available one, but the secrets may have changed since
	if err := svc.ValidateInstanceProvider(id); err != nil {
		return nil, captchaUnavailable("%v", err)
	}
	prov := svc.byID[id]
	siteKey, secret, _ := prov.InstanceKey()
	return &CaptchaPolicy{Provider: prov.ID(), SiteKey: siteKey, provider: prov, secret: secret}, nil
}

// register adds the given provider to the service and registers its extension with the given registry. keyProvided
// tells whether the provider's key is configured at the instance level
func (svc *captchaService) register(reg DomainExtensionRegistry, p captchaProvider, keyProvided bool) error {
	logger.Infof("Registering CAPTCHA extension %s", p.ExtensionID())
	if err := reg.Register(p.ExtensionID(), keyProvided); err != nil {
		return err
	}
	svc.providers[p.ExtensionID()] = p
	svc.byID[p.ID()] = p
	return nil
}

// Names of the extension parameters
const (
	paramNameSiteKey      = "siteKey"   // Provider's own site key
	paramNameSecret       = "secret"    // Provider's own secret
	paramNamePowMaxNumber = "maxNumber" // Proof-of-work difficulty
)

// domainIDOf returns the ID of the given domain, or nil if it's nil
func domainIDOf(domain *data.Domain) *uuid.UUID {
	if domain == nil {
		return nil
	}
	return &domain.ID
}

// captchaHosts returns the hostnames a CAPTCHA challenge may have been solved on for the given domain: the domain's own
// and those of the origins it allows to embed comments. For the Administration UI (domain == nil), it's the instance's
// hostname. Returns nil if any hostname will do
func captchaHosts(domain *data.Domain) []string {
	if domain == nil {
		return []string{config.ServerConfig.ParsedBaseURL().Hostname()}
	}
	hosts := []string{hostnameOf(domain.Host)}
	allowed := Services.DomainConfigService(nil).GetString(&domain.ID, data.DomainConfigKeyEmbedOriginsAllowed)
	for s := range strings.SplitSeq(allowed, ",") {
		switch s = strings.TrimSpace(s); s {
		case "*":
			// Any origin is allowed
			return nil
		case "", "$", "null":
			// The domain's own host, which is already there, or none
		default:
			hosts = append(hosts, hostnameOf(s))
		}
	}
	return hosts
}

// hostnameOf returns the given host stripped of its port, if any
func hostnameOf(host string) string {
	return (&url.URL{Host: host}).Hostname()
}
