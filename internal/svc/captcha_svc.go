package svc

import (
	"errors"
	"fmt"
	"net/http"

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
	CaptchaActionUnregisteredComment = models.CaptchaActionUnregisteredComment // Submitting a comment without registration
	CaptchaActionSignup              = models.CaptchaActionSignup              // Signing up locally
)

// captchaActions lists the actions a domain can protect, each with the domain config item that tells whether it does,
// in the order they're reported in
var captchaActions = []struct {
	action CaptchaAction
	key    data.DynConfigItemKey
}{
	{CaptchaActionUnregisteredComment, data.DomainConfigKeyCaptchaUnregistered},
	{CaptchaActionSignup, data.DomainConfigKeyCaptchaSignup},
}

// maxCaptchaTokenLength is the maximum length of a CAPTCHA solution accepted in the request header
const maxCaptchaTokenLength = 4096

// ErrCaptchaRequired is returned when an action requires a CAPTCHA solution, but the request carries none
var ErrCaptchaRequired = errors.New("CAPTCHA solution is required")

// ErrCaptchaUnavailable is returned when a challenge is requested for an action that doesn't need one, or one the
// domain's CAPTCHA provider doesn't issue
var ErrCaptchaUnavailable = errors.New("CAPTCHA challenge is not available")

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
	Provider string // Provider ID, as reported to the clients
	SiteKey  string // Provider's site key, if it needs one
	provider captchaProvider
}

// CaptchaService checks that the actions a bot could perform without an account are performed by a human, or at least
// at a cost
type CaptchaService interface {
	// Init the service, registering the CAPTCHA extensions with the given registry
	Init(reg DomainExtensionRegistry) error
	// Challenge issues a proof-of-work challenge for the given action on the given domain. Returns
	// ErrCaptchaUnavailable if the action isn't protected on the domain, or not with proof of work
	Challenge(domainID *uuid.UUID, action CaptchaAction) (*models.CaptchaChallenge, error)
	// E2eSetup overrides the proof-of-work difficulty and the token accepted as a solution of any challenge (only used
	// for e2e testing). A nil value leaves the corresponding setting unchanged
	E2eSetup(maxNumber *int, passToken *string)
	// Info returns the CAPTCHA in effect on the given domain, or nil if no action requires one
	Info(domainID *uuid.UUID) (*exmodels.CaptchaInfo, error)
	// Policy returns the policy protecting the given action on the given domain, or nil if the action isn't protected
	Policy(domainID *uuid.UUID, action CaptchaAction) (*CaptchaPolicy, error)
	// Verify checks the CAPTCHA solution carried by the given request, if the given action on the given domain requires
	// one. It returns the policy in effect (nil if there's none), and ErrCaptchaRequired if the request carries no
	// solution, a *CaptchaFailedError if the solution is wrong, or any other error that occurred
	Verify(r *http.Request, domainID *uuid.UUID, action CaptchaAction) (*CaptchaPolicy, error)
}

// captchaProvider verifies solutions of CAPTCHA challenges
type captchaProvider interface {
	// ExtensionID returns the ID of the domain extension that enables the provider
	ExtensionID() models.DomainExtensionID
	// ID returns the provider ID, as reported to the clients
	ID() string
	// SiteKey returns the site key of the provider configured by the given extension, if the provider needs one
	SiteKey(ext *data.DomainExtension) string
	// Verify checks the given solution for the given action on the given domain, returning a *CaptchaFailedError if
	// it's wrong
	Verify(token string, domainID *uuid.UUID, action CaptchaAction) error
}

//----------------------------------------------------------------------------------------------------------------------

// captchaService is a blueprint CaptchaService implementation. Its providers are only registered on initialisation
type captchaService struct {
	providers map[models.DomainExtensionID]captchaProvider // Available providers, by the ID of the extension enabling each
	pow       *powProvider                                 // The proof-of-work provider, nil if it's disabled
}

// newCaptchaService returns a new captchaService with no providers
func newCaptchaService() *captchaService {
	return &captchaService{providers: make(map[models.DomainExtensionID]captchaProvider)}
}

func (svc *captchaService) Init(reg DomainExtensionRegistry) error {
	// Proof of work, unless disabled
	if !config.SecretsConfig.Extensions.Pow.Disable {
		p := newPowProvider(powKey(config.SecretsConfig.SigningKey()), spendPowChallenge)
		if err := svc.register(reg, p); err != nil {
			return err
		}
		svc.pow = p
	}
	return nil
}

func (svc *captchaService) Challenge(domainID *uuid.UUID, action CaptchaAction) (*models.CaptchaChallenge, error) {
	// Only issue a challenge if the domain protects the action with proof of work
	if p, err := svc.Policy(domainID, action); err != nil {
		return nil, err
	} else if p == nil || svc.pow == nil || p.provider != captchaProvider(svc.pow) {
		return nil, ErrCaptchaUnavailable
	}
	return svc.pow.Challenge(domainID, action)
}

func (svc *captchaService) E2eSetup(maxNumber *int, passToken *string) {
	if svc.pow != nil {
		svc.pow.setup(maxNumber, passToken)
	}
}

func (svc *captchaService) Info(domainID *uuid.UUID) (*exmodels.CaptchaInfo, error) {
	// Find the provider enabled for the domain
	prov, ext, err := svc.domainProvider(domainID)
	if err != nil || prov == nil {
		return nil, err
	}

	// Collect the actions the domain protects
	dcs := Services.DomainConfigService(nil)
	var actions []string
	for _, a := range captchaActions {
		if dcs.GetBool(domainID, a.key) {
			actions = append(actions, string(a.action))
		}
	}
	if len(actions) == 0 {
		return nil, nil
	}
	return &exmodels.CaptchaInfo{Provider: prov.ID(), SiteKey: prov.SiteKey(ext), Actions: actions}, nil
}

func (svc *captchaService) Policy(domainID *uuid.UUID, action CaptchaAction) (*CaptchaPolicy, error) {
	// Find the config item that tells whether the action is protected
	var key data.DynConfigItemKey
	for _, a := range captchaActions {
		if a.action == action {
			key = a.key
			break
		}
	}
	if key == "" {
		return nil, fmt.Errorf("unknown CAPTCHA action %q", action)
	}

	// Find the provider enabled for the domain
	prov, ext, err := svc.domainProvider(domainID)
	if err != nil || prov == nil {
		return nil, err
	}

	// Check the domain protects the action
	if !Services.DomainConfigService(nil).GetBool(domainID, key) {
		return nil, nil
	}
	return &CaptchaPolicy{Provider: prov.ID(), SiteKey: prov.SiteKey(ext), provider: prov}, nil
}

func (svc *captchaService) Verify(r *http.Request, domainID *uuid.UUID, action CaptchaAction) (*CaptchaPolicy, error) {
	// Find the policy protecting the action, if any
	p, err := svc.Policy(domainID, action)
	if err != nil || p == nil {
		return nil, err
	}

	// Verify the solution
	token := r.Header.Get(util.HeaderCaptcha)
	switch {
	case token == "":
		return p, ErrCaptchaRequired
	case len(token) > maxCaptchaTokenLength:
		return p, captchaFailed("solution is too long")
	}
	if err := p.provider.Verify(token, domainID, action); err != nil {
		logger.Debugf("captchaService.Verify(%s, %q): %v", domainID, action, err)
		return p, err
	}
	return p, nil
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

// register adds the given provider to the service and registers its extension with the given registry
func (svc *captchaService) register(reg DomainExtensionRegistry, p captchaProvider) error {
	logger.Infof("Registering CAPTCHA extension %s", p.ExtensionID())
	if err := reg.Register(p.ExtensionID(), false); err != nil {
		return err
	}
	svc.providers[p.ExtensionID()] = p
	return nil
}
