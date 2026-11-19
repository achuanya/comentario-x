package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"github.com/markbates/goth"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

// Verifier is a global VerifierService implementation
var Verifier VerifierService = &verifier{}

// VerifierService is an API service interface for data and permission verification
type VerifierService interface {
	// AbsoluteURL verifies the provided string represents a valid absoluteURL. If allowHTTP is false, it must also be a
	// secure one
	AbsoluteURL(s string, allowHTTP bool) *exmodels.Error
	// CaptchaPassed verifies the request carries a valid solution of a CAPTCHA challenge, if the given action on the
	// given domain requires one. If the solution can't be verified because the provider is unavailable, the request
	// fails, unless failOpen is true, in which case it passes, and unverified is returned true
	CaptchaPassed(r *http.Request, domain *data.Domain, action svc.CaptchaAction, failOpen bool) (unverified bool, errm *exmodels.Error)
	// InstanceCaptchaPassed verifies the request carries a valid solution of a CAPTCHA challenge, if the given action in
	// the Administration UI requires one. email is the address the action is performed for, which a failure is
	// recorded under
	InstanceCaptchaPassed(r *http.Request, action svc.CaptchaAction, email string) *exmodels.Error
	// LoginCaptchaPassed verifies the request carries a valid solution of a CAPTCHA challenge, if logging the given
	// user in to the given domain (nil for the Administration UI) requires one, given the user's failed login attempts.
	// If the solution can't be verified because the provider is unavailable, the request passes
	LoginCaptchaPassed(r *http.Request, domain *data.Domain, user *data.User) *exmodels.Error
	// DomainConfigItems verifies the passed config items are valid
	DomainConfigItems(items []*models.DynamicConfigItem) *exmodels.Error
	// DomainHostCanBeAdded verifies the given host is valid and not existing yet
	DomainHostCanBeAdded(host string) *exmodels.Error
	// DomainOrigin verifies the given domain allows serving the provided request (based on its Origin header)
	DomainOrigin(domain *data.Domain, req *http.Request) *exmodels.Error
	// DomainPageCanUpdatePathTo verifies the given domain page is allowed to change its path to the provided new value
	DomainPageCanUpdatePathTo(page *data.DomainPage, newPath string) *exmodels.Error
	// DomainSSOConfig verifies the given domain is properly configured for SSO authentication
	DomainSSOConfig(domain *data.Domain) *exmodels.Error
	// FederatedIdProvider verifies the federated identity provider specified by its ID is properly configured for
	// authentication, and returns the corresponding Provider interface
	FederatedIdProvider(id models.FederatedIdpID) (goth.Provider, *exmodels.Error)
	// FederatedIdProviders verifies each federated identity provider is properly configured for authentication
	FederatedIdProviders(ids []models.FederatedIdpID) *exmodels.Error
	// IsAnotherUser checks if the given user is not the current user
	IsAnotherUser(curUserID, userID *uuid.UUID) *exmodels.Error
	// LocalSignupEnabled checks if users are allowed to sign up locally. If domainID == nil, it's a frontend (Admin UI)
	// sign-up
	LocalSignupEnabled(domainID *uuid.UUID) *exmodels.Error
	// UserCanAddDomain checks if the provided user is allowed to register a new domain (and become its owner)
	UserCanAddDomain(user *data.User) *exmodels.Error
	// UserCanChangeEmailTo verifies the user can change their email to the new given value
	UserCanChangeEmailTo(user *data.User, newEmail string) *exmodels.Error
	// UserCanDeleteComment verifies the given domain user is allowed to delete the specified comment. domainUser can be
	// nil
	UserCanDeleteComment(domainID *uuid.UUID, user *data.User, domainUser *data.DomainUser, comment *data.Comment) *exmodels.Error
	// UserCanManageDomain verifies the given user is a superuser or the domain user is a domain owner. domainUser can
	// be nil
	UserCanManageDomain(user *data.User, domainUser *data.DomainUser) *exmodels.Error
	// UserCanModerateDomain verifies the given user is a superuser or the domain user is a domain moderator. domainUser
	// can be nil
	UserCanModerateDomain(user *data.User, domainUser *data.DomainUser) *exmodels.Error
	// UserCanSignupWithEmail verifies the user can sign up using then given email
	UserCanSignupWithEmail(email string) *exmodels.Error
	// UserCanUpdateComment verifies the given domain user is allowed to update the specified comment. domainUser can be
	// nil
	UserCanUpdateComment(domainID *uuid.UUID, user *data.User, domainUser *data.DomainUser, comment *data.Comment) *exmodels.Error
	// UserCurrentPassword verifies the current user's password is correct. It also has a built-in sleep on a wrong
	// password to discourage brute-force attacks
	UserCurrentPassword(user *data.User, pwd string) *exmodels.Error
	// UserIsAuthenticated verifies the given user is an authenticated one
	UserIsAuthenticated(user *data.User) *exmodels.Error
	// UserIsLocal verifies the user is a locally authenticated one
	UserIsLocal(user *data.User) *exmodels.Error
	// UserIsNotSystem verifies the user isn't a system account
	UserIsNotSystem(user *data.User) *exmodels.Error
	// UserIsSuperuser verifies the given user is a superuser
	UserIsSuperuser(user *data.User) *exmodels.Error
}

//----------------------------------------------------------------------------------------------------------------------

// verifier is a blueprint VerifierService implementation
type verifier struct{}

func (v *verifier) AbsoluteURL(s string, allowHTTP bool) *exmodels.Error {
	if _, err := util.ParseAbsoluteURL(s, allowHTTP, false); err != nil {
		return exmodels.ErrorInvalidURL.WithDetails(err.Error())
	}

	// Succeeded
	return nil
}

func (v *verifier) CaptchaPassed(r *http.Request, domain *data.Domain, action svc.CaptchaAction, failOpen bool) (bool, *exmodels.Error) {
	errm := captchaVerify(r, domain, action, func(details data.AuditDetails) *svc.AuditEvent {
		return svc.AuditDomainEvent("captcha.failed", domain, details)
	})
	if failOpen && errm == exmodels.ErrorCaptchaUnavailable {
		return true, nil
	}
	return false, errm
}

func (v *verifier) InstanceCaptchaPassed(r *http.Request, action svc.CaptchaAction, email string) *exmodels.Error {
	return captchaVerify(r, nil, action, func(details data.AuditDetails) *svc.AuditEvent {
		return &svc.AuditEvent{Action: "captcha.failed", ObjectType: intf.AuditObjectUser, ObjectName: email, Details: details}
	})
}

func (v *verifier) LoginCaptchaPassed(r *http.Request, domain *data.Domain, user *data.User) *exmodels.Error {
	// Only challenge an account that has had enough failed attempts
	if !svc.Services.CaptchaService().LoginNeedsCaptcha(domain, user.FailedLoginAttempts) {
		return nil
	}
	errm := captchaVerify(r, domain, svc.CaptchaActionLogin, func(details data.AuditDetails) *svc.AuditEvent {
		if domain != nil {
			return svc.AuditDomainEvent("captcha.failed", domain, details)
		}
		return auditSelfEvent("captcha.failed", user, details)
	})

	// Fail open when the provider is unavailable: the failed attempts only reset on a successful login, so failing
	// closed would keep every account past the threshold, superusers who could fix the CAPTCHA included, out until the
	// provider is back. Logging in creates nothing, and the lockout still limits password guessing meanwhile
	if errm == exmodels.ErrorCaptchaUnavailable {
		return nil
	}
	return errm
}

// captchaErrorDetails returns the details of a captcha-required or captcha-failed error under the given policy: a JSON
// object with the provider ID and its site key, if any, which a client that didn't expect a challenge needs to show one
func captchaErrorDetails(p *svc.CaptchaPolicy) string {
	b, err := json.Marshal(struct {
		Provider string `json:"provider"`
		SiteKey  string `json:"siteKey,omitempty"`
	}{p.Provider, p.SiteKey})
	if err != nil {
		return ""
	}
	return string(b)
}

// captchaVerify verifies the CAPTCHA solution carried by the request, if the given action on the given domain (nil for
// the Administration UI) requires one. A failure is recorded as the event made by auditEvent, given the details. If
// the provider is unavailable, it returns exmodels.ErrorCaptchaUnavailable itself, without details
func captchaVerify(r *http.Request, domain *data.Domain, action svc.CaptchaAction, auditEvent func(data.AuditDetails) *svc.AuditEvent) *exmodels.Error {
	p, err := svc.Services.CaptchaService().Verify(r, domain, action)
	var failed *svc.CaptchaFailedError
	switch {
	case err == nil:
		return nil

	case errors.Is(err, svc.ErrCaptchaRequired):
		return exmodels.ErrorCaptchaRequired.WithDetails(captchaErrorDetails(p))

	case errors.As(err, &failed):
		// Record the failure, throttled, since anyone can cause it over and over
		auditThrottled(nil, r, auditEvent(data.AuditDetails{"action": string(action), "reason": failed.Reason}), intf.AuditOutcomeFailed)
		return exmodels.ErrorCaptchaFailed.WithDetails(captchaErrorDetails(p))

	case errors.Is(err, svc.ErrCaptchaUnavailable):
		// This one is about the server, not the client, so it's worth a warning
		logger.Warningf("CAPTCHA verification for %q unavailable: %v", action, err)
		return exmodels.ErrorCaptchaUnavailable
	}
	return newError(err)
}

func (v *verifier) DomainConfigItems(items []*models.DynamicConfigItem) *exmodels.Error {
	// Iterate every item from the list
	for _, item := range items {
		// Pass the key and the value to the domain config service for validation
		if err := svc.Services.DomainConfigService(nil).ValidateKeyValue(conv.Value(item.Key), conv.Value(item.Value)); err != nil {
			return exmodels.ErrorInvalidPropertyValue.WithDetails(err.Error())
		}
	}

	// Succeeded
	return nil
}

func (v *verifier) DomainOrigin(domain *data.Domain, req *http.Request) *exmodels.Error {
	// Fetch and extract host from the Origin header
	var host string
	if o := req.Header.Get("Origin"); o != "" && o != "null" {
		if u, err := url.Parse(o); err != nil {
			return exmodels.ErrorDomainVerification.WithDetailsf("invalid Origin header value: %q", o)
		} else {
			host = u.Host
		}
	}

	// Fetch allowed origins for the domain and split them on ","
	allowed := svc.Services.DomainConfigService(nil).GetString(&domain.ID, data.DomainConfigKeyEmbedOriginsAllowed)
	for s := range strings.SplitSeq(allowed, ",") {
		switch strings.TrimSpace(s) {
		// "*" means no origin check is necessary (any origin will do)
		case "*":
			return nil

		// A single "$" means the domain's host
		case "$":
			if host == domain.Host {
				return nil
			}

		// "null" means empty origin is allowed
		case "null":
			if host == "" {
				return nil
			}

		// Match against the host (unless it's an empty string)
		case host:
			if host != "" {
				return nil
			}
		}
	}

	// No match
	if host != "" {
		return exmodels.ErrorDomainVerification.WithDetailsf("failed check for origin host %q", host)
	}
	return exmodels.ErrorDomainVerification.WithDetails("missing Origin header")
}

func (v *verifier) DomainPageCanUpdatePathTo(page *data.DomainPage, newPath string) *exmodels.Error {
	// If the path isn't changing, it's always okay
	if page.Path == newPath {
		return nil
	}

	// Try to find an existing page with that path
	if _, err := svc.Services.PageService(nil).FindByDomainPath(&page.DomainID, newPath); err == nil {
		// Path is already used by another page
		return exmodels.ErrorPagePathAlreadyExists
	} else if !errors.Is(err, svc.ErrNotFound) {
		// Any database error other than "not found"
		return newError(err)
	}

	// Succeeded
	return nil
}

func (v *verifier) DomainHostCanBeAdded(host string) *exmodels.Error {
	// Validate the host
	if ok, _, _ := util.IsValidHostPort(host); !ok {
		logger.Debugf("DomainNew(): %q is not a valid host[:port]", host)
		return exmodels.ErrorInvalidPropertyValue.WithDetails(host)
	}

	// Make sure domain host isn't taken yet
	if _, err := svc.Services.DomainService(nil).FindByHost(host); err == nil {
		// Domain host already exists in the DB
		return exmodels.ErrorHostAlreadyExists
	} else if !errors.Is(err, svc.ErrNotFound) {
		// Any database error other than "not found"
		return newError(err)
	}

	// Succeeded
	return nil
}

func (v *verifier) DomainSSOConfig(domain *data.Domain) *exmodels.Error {
	// Verify there's a domain
	if domain == nil {
		return exmodels.ErrorMissingPropertyValue.WithDetails("domain")

		// Verify SSO is at all enabled
	} else if !domain.AuthSSO {
		return exmodels.ErrorSSOMisconfigured.WithDetails("SSO isn't enabled")

		// Verify SSO URL is set
	} else if domain.SSOURL == "" {
		return exmodels.ErrorSSOMisconfigured.WithDetails("SSO URL is missing")

		// Verify SSO URL is valid and secure (allow insecure in e2e-testing mode)
	} else if _, err := util.ParseAbsoluteURL(domain.SSOURL, config.ServerConfig.Dev.E2e, false); err != nil {
		return exmodels.ErrorSSOMisconfigured.WithDetails(err.Error())

		// Verify SSO secret is encoded properly
	} else if sec, err := domain.SSOSecretBytes(); err != nil {
		return exmodels.ErrorSSOMisconfigured.WithDetails("SSO secret is invalid")

		// Verify SSO secret is set
	} else if sec == nil {
		return exmodels.ErrorSSOMisconfigured.WithDetails("SSO secret isn't configured")
	}

	// Succeeded
	return nil
}

func (v *verifier) FederatedIdProvider(id models.FederatedIdpID) (goth.Provider, *exmodels.Error) {
	if known, conf, p, _ := config.GetFederatedIdP(id); !known {
		// Provider ID not known
		return nil, exmodels.ErrorIdPUnknown.WithDetails(string(id))
	} else if !conf {
		// Provider not configured
		return nil, exmodels.ErrorIdPUnconfigured.WithDetails(string(id))
	} else {
		// Succeeded
		return p, nil
	}
}

func (v *verifier) FederatedIdProviders(ids []models.FederatedIdpID) *exmodels.Error {
	// Iterate the IDs
	for _, id := range ids {
		// Exit on the first error
		if _, errm := v.FederatedIdProvider(id); errm != nil {
			return errm
		}
	}

	// Succeeded
	return nil
}

func (v *verifier) IsAnotherUser(curUserID, userID *uuid.UUID) *exmodels.Error {
	if *curUserID == *userID {
		return exmodels.ErrorSelfOperation
	}
	return nil
}

func (v *verifier) LocalSignupEnabled(domainID *uuid.UUID) *exmodels.Error {
	var item *data.DynConfigItem
	var err error
	if domainID == nil {
		// Frontend signup
		item, err = svc.Services.DynConfigService().Get(data.ConfigKeyAuthSignupEnabled)

	} else {
		// Embed signup
		item, err = svc.Services.DomainConfigService(nil).Get(domainID, data.DomainConfigKeyLocalSignupEnabled)
	}

	// Check for error
	if err != nil {
		return newError(err)
	}

	// If signup is disabled
	if !item.AsBool() {
		return exmodels.ErrorSignupsForbidden
	}

	// Signup allowed
	return nil
}

func (v *verifier) UserCanAddDomain(user *data.User) *exmodels.Error {
	// If the user isn't a superuser and no new owners are allowed
	if !user.IsSuperuser && !svc.Services.DynConfigService().GetBool(data.ConfigKeyOperationNewOwnerEnabled) {
		// Check if this user already owns any domain
		if i, err := svc.Services.DomainService(nil).CountForUser(&user.ID, true, false); err != nil {
			return newError(err)
		} else if i == 0 {
			// Not an owner
			return exmodels.ErrorNewOwnersForbidden
		}
	}
	return nil
}

func (v *verifier) UserCanChangeEmailTo(user *data.User, newEmail string) *exmodels.Error {
	// Make sure the user is local
	if errm := v.UserIsLocal(user); errm != nil {
		return errm
	}

	// Don't bother if the email isn't changing
	if user.Email == newEmail {
		return nil
	}

	// Validate the new email
	if !util.IsValidEmail(newEmail) {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("email")
	}

	// Try to find an existing user by email
	if _, err := svc.Services.UserService(nil).FindUserByEmail(newEmail); errors.Is(err, svc.ErrNotFound) {
		// Success: no such email yet
		return nil
	} else if err != nil {
		// Any other DB error
		return newError(err)
	}

	// Email is already registered
	return exmodels.ErrorEmailAlreadyExists
}

func (v *verifier) UserCanDeleteComment(domainID *uuid.UUID, user *data.User, domainUser *data.DomainUser, comment *data.Comment) *exmodels.Error {
	// If the user is a moderator+, deletion is controlled by the "moderator deletion" setting
	if (user.IsSuperuser || domainUser.CanModerate()) &&
		svc.Services.DomainConfigService(nil).GetBool(domainID, data.DomainConfigKeyCommentDeletionModerator) {
		return nil
	}

	// If it's the comment author, deletion is controlled by the "author deletion" setting
	if !comment.IsAnonymous() &&
		domainUser != nil &&
		comment.UserCreated.UUID == domainUser.UserID &&
		svc.Services.DomainConfigService(nil).GetBool(domainID, data.DomainConfigKeyCommentDeletionAuthor) {
		return nil
	}

	// Deletion not allowed
	return exmodels.ErrorNotAllowed
}

func (v *verifier) UserCanManageDomain(user *data.User, domainUser *data.DomainUser) *exmodels.Error {
	if user.IsSuperuser || domainUser.IsAnOwner() {
		return nil
	}
	return exmodels.ErrorNotDomainOwner
}

func (v *verifier) UserCanModerateDomain(user *data.User, domainUser *data.DomainUser) *exmodels.Error {
	if user.IsSuperuser || domainUser.CanModerate() {
		return nil
	}
	return exmodels.ErrorNotModerator
}

func (v *verifier) UserCanSignupWithEmail(email string) *exmodels.Error {
	// Try to find an existing user by email
	user, err := svc.Services.UserService(nil).FindUserByEmail(email)
	if errors.Is(err, svc.ErrNotFound) {
		// Success: no such email
		return nil
	} else if err != nil {
		// Any other DB error
		return exmodels.ErrorUnknown
	}

	// Email found. If a local account exists
	if user.IsLocal() {
		// Account already exists
		return exmodels.ErrorEmailAlreadyExists
	}

	// Existing account is a federated one. If the user logs in via SSO
	if user.FederatedSSO {
		return exmodels.ErrorLoginUsingSSO
	}

	// User logs in using a federated IdP
	return exmodels.ErrorLoginUsingIdP.WithDetails(user.FederatedIdP.String)
}

func (v *verifier) UserCanUpdateComment(domainID *uuid.UUID, user *data.User, domainUser *data.DomainUser, comment *data.Comment) *exmodels.Error {
	// If the user is a moderator+, editing is controlled by the "moderator editing" setting
	if (user.IsSuperuser || domainUser.CanModerate()) &&
		svc.Services.DomainConfigService(nil).GetBool(domainID, data.DomainConfigKeyCommentEditingModerator) {
		return nil
	}

	// If it's the comment author, editing is controlled by the "author editing" setting
	if !comment.IsAnonymous() &&
		domainUser != nil &&
		comment.UserCreated.UUID == domainUser.UserID &&
		svc.Services.DomainConfigService(nil).GetBool(domainID, data.DomainConfigKeyCommentEditingAuthor) {
		return nil
	}

	// Editing not allowed
	return exmodels.ErrorNotAllowed
}

func (v *verifier) UserCurrentPassword(user *data.User, pwd string) *exmodels.Error {
	if !user.VerifyPassword(pwd) {
		// Sleep a while to discourage brute-force attacks
		time.Sleep(util.WrongAuthDelayMax)
		return exmodels.ErrorWrongCurPassword
	}
	return nil
}

func (v *verifier) UserIsAuthenticated(user *data.User) *exmodels.Error {
	if user.IsAnonymous() {
		return exmodels.ErrorUnauthenticated
	}
	return nil
}

func (v *verifier) UserIsLocal(user *data.User) *exmodels.Error {
	if !user.IsLocal() {
		return exmodels.ErrorNoLocalUser
	}
	return nil
}

func (v *verifier) UserIsNotSystem(user *data.User) *exmodels.Error {
	if user.SystemAccount {
		return exmodels.ErrorImmutableAccount
	}
	return nil
}

func (v *verifier) UserIsSuperuser(user *data.User) *exmodels.Error {
	if !user.IsSuperuser {
		return exmodels.ErrorNoSuperuser
	}
	return nil
}
