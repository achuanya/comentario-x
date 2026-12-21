package handlers

import (
	"errors"
	"net/http"
	"strings"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

// PrincipalResponder is an interface for a responder with the SetPayload method for returning a principal
type PrincipalResponder interface {
	middleware.Responder
	SetPayload(*models.Principal)
}

func AuthConfirm(params api_general.AuthConfirmParams, user *data.User) middleware.Responder {
	// Don't bother if the user is already confirmed
	if !user.Confirmed {
		// Update the user
		if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
			if err := svc.Services.UserService(tx).ConfirmUser(user); err != nil {
				return err
			}

			// Record the action
			return audit(tx, user, params.HTTPRequest, auditSelfEvent("user.confirm", user, nil))
		}); err != nil {
			return newError(err)
		}
	}

	// Determine the redirect location
	u := user.SignupURL
	if u == "" {
		// Redirect to the UI login page if none
		u = svc.Services.I18nService().FrontendURL(user.LangID, "auth/login", map[string]string{"confirmed": "true"})

		// If there's a signup URL, make sure it's a valid URL and redirect to it
	} else if errm := Verifier.AbsoluteURL(u, true); errm != nil {
		return errm
	}

	// Redirect the user's browser
	return api_general.NewAuthConfirmTemporaryRedirect().WithLocation(u)
}

func AuthDeleteProfile(params api_general.AuthDeleteProfileParams, user *data.User) middleware.Responder {
	// If the current user is a superuser, make sure there are others
	if user.IsSuperuser {
		if cnt, err := svc.Services.UserService(nil).CountUsers(true, false, false, true, true); err != nil {
			return newError(err)
		} else if cnt <= 1 {
			return exmodels.ErrorDeletingLastSuperuser
		}
	}

	// Figure out which domains the user owns
	ownedDomains, _, err := svc.Services.DomainService(nil).ListOwnedBy(&user.ID)
	if err != nil {
		return newError(err)
	}

	// If the user owns domains, make sure there are other owners in each of them
	var toBeOrphaned []string
	if len(ownedDomains) > 0 {
		// Figure out which domains have no other owners
		for _, d := range ownedDomains {
			hasOtherOwners := false
			_, dus, err := svc.Services.UserService(nil).ListByDomain(&d.ID, false, "", "", "", data.SortAsc, -1)
			if err != nil {
				return newError(err)
			}
			for _, du := range dus {
				if du.IsOwner && du.UserID != user.ID {
					hasOtherOwners = true
					break
				}
			}

			// If no other owner is found
			if !hasOtherOwners {
				toBeOrphaned = append(toBeOrphaned, d.Host)
			}
		}
	}

	// Verify none are to be orphaned
	if len(toBeOrphaned) > 0 {
		return exmodels.ErrorDeletingLastOwner.WithDetails(strings.Join(toBeOrphaned, ", "))
	}

	// Delete the user, optionally deleting their comments
	var cntDel int64
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) (err error) {
		if cntDel, err = svc.Services.UserService(tx).DeleteUserByID(user, params.Body.DeleteComments, params.Body.PurgeComments); err != nil {
			return
		}

		// Post an audit record
		if err := audit(tx, user, params.HTTPRequest, svc.AuditUserEvent("user.delete", user, data.AuditDetails{
			"self":                 true,
			"deleteComments":       params.Body.DeleteComments,
			"purgeComments":        params.Body.PurgeComments,
			"countDeletedComments": cntDel,
		})); err != nil {
			return err
		}

		// Remove the user's personal data from the audit log, the entry above included
		return svc.Services.AuditService(tx).ScrubUser(user)
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewAuthDeleteProfileOK().
		WithPayload(&api_general.AuthDeleteProfileOKBody{CountDeletedComments: cntDel})
}

// AuthLogin logs a user in using local authentication (email and password)
func AuthLogin(params api_general.AuthLoginParams) middleware.Responder {
	// Check the user's credentials
	user, errm := verifyLocalLogin(
		data.EmailPtrToString(params.Body.Email),
		conv.Value(params.Body.Password),
		nil,
		params.HTTPRequest)
	if errm != nil {
		return errm
	}

	// Log the user in
	var us *data.UserSession
	if errm := svc.Services.WithTxEx(func(tx *persistence.DatabaseTx) (e *exmodels.Error) {
		us, e = loginUser(tx, user, "", params.HTTPRequest)
		return
	}); errm != nil {
		return errm
	}

	// Update the user's avatar, if necessary, after the transaction is committed
	updateUserGravatar(user)

	// Succeeded. Return a principal and a session cookie
	return authAddUserSessionToResponse(api_general.NewAuthLoginOK(), user, us)
}

func AuthLoginTokenNew(_ api_general.AuthLoginTokenNewParams) middleware.Responder {
	// Create an anonymous login token
	t, err := authCreateLoginToken(nil)
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewAuthLoginTokenNewOK().WithPayload(&api_general.AuthLoginTokenNewOKBody{Token: t.Value})
}

func AuthLoginTokenRedeem(params api_general.AuthLoginTokenRedeemParams, user *data.User) middleware.Responder {
	// Verify the user can log in and create a new session
	var us *data.UserSession
	if errm := svc.Services.WithTxEx(func(tx *persistence.DatabaseTx) *exmodels.Error {
		var e *exmodels.Error
		us, e = loginUser(tx, user, "", params.HTTPRequest)
		return e
	}); errm != nil {
		return errm
	}

	// Update the user's avatar, if necessary, after the transaction is committed
	updateUserGravatar(user)

	// Succeeded. Return a principal and a session cookie
	return authAddUserSessionToResponse(api_general.NewAuthLoginTokenRedeemOK(), user, us)
}

func AuthLogout(params api_general.AuthLogoutParams, user *data.User) middleware.Responder {
	// Extract session from the cookie
	_, sessionID, err := svc.Services.AuthService(nil).FetchUserSessionIDFromCookie(params.HTTPRequest)
	if err != nil {
		return exmodels.ErrorUnauthorized
	}

	// Delete the session token, ignoring any error
	if svc.Services.UserService(nil).DeleteUserSession(sessionID) == nil {
		// Record the action
		auditDetached(user, params.HTTPRequest, auditSelfEvent("auth.logout", user, nil), intf.AuditOutcomeSuccess)
	}

	// Regardless of whether the above was successful, return a success response, removing the session cookie
	return NewCookieResponder(api_general.NewAuthLogoutNoContent()).WithoutCookie(util.CookieNameUserSession, "/")
}

func AuthPwdResetChange(params api_general.AuthPwdResetChangeParams, user *data.User) middleware.Responder {
	// Verify it's a local user
	if errm := Verifier.UserIsLocal(user); errm != nil {
		return errm
	}

	// Update the user's password
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.UserService(tx).Update(user.WithPassword(data.PasswordPtrToString(params.Body.Password))); err != nil {
			return err
		}
		// Post an audit record
		return audit(tx, user, params.HTTPRequest, auditSelfEvent("user.password.reset", user, nil))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewAuthPwdResetChangeNoContent()
}

func AuthPwdResetSendEmail(params api_general.AuthPwdResetSendEmailParams) middleware.Responder {
	// Anyone can request a reset, over and over, so every request is recorded throttled, on behalf of an anonymous
	// requester. One for an existing user is about that user, who may read it, too
	r := params.HTTPRequest
	email := data.EmailPtrToString(params.Body.Email)
	const action = "auth.forgotPwd"

	// Verify the CAPTCHA, if required, before anything else: every request may cost an email
	check := CaptchaCheck{
		Action:        svc.CaptchaActionPasswordReset,
		IfUnavailable: CaptchaFailClosed,
		Audit:         captchaAuditEmail(email),
	}
	if _, errm := Verifier.CaptchaPassed(r, &check); errm != nil {
		return errm
	}

	// Find the user with that email
	user, err := svc.Services.UserService(nil).FindUserByEmail(email)
	if errors.Is(err, svc.ErrNotFound) {
		// No such email: record the request under the email it was made with, readable by superusers only, and apply a
		// random delay to discourage email polling
		auditThrottled(
			nil,
			r,
			&svc.AuditEvent{
				Action:     action,
				ObjectType: intf.AuditObjectUser,
				ObjectName: email,
				Details:    data.AuditDetails{"reason": "unknownUser"},
			},
			intf.AuditOutcomeFailed)
		util.RandomSleep(util.WrongAuthDelayMin, util.WrongAuthDelayMax)

	} else if err != nil {
		// Any other error
		return newError(err)

		// User found. A federated user has no password to reset
	} else if !user.IsLocal() {
		auditThrottled(nil, r, auditSelfEvent(action, user, data.AuditDetails{"reason": "notLocal"}), intf.AuditOutcomeFailed)
		util.RandomSleep(util.WrongAuthDelayMin, util.WrongAuthDelayMax)

		// Check if the account is locked
	} else if user.IsLocked {
		auditThrottled(nil, r, auditSelfEvent(action, user, data.AuditDetails{"reason": exmodels.ErrorUserLocked.ID}), intf.AuditOutcomeDenied)
		return exmodels.ErrorUserLocked

		// Generate a random password-reset token
	} else if token, err := data.NewToken(&user.ID, data.TokenScopeResetPassword, util.UserPwdResetDuration, false); err != nil {
		return newError(err)

		// Persist the token
	} else if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error { return svc.Services.TokenService(tx).Create(token) }); err != nil {
		return newError(err)

		// Send out an email
	} else if err := svc.Services.MailService().SendPasswordReset(user, token, pwdResetDomain(user, params.Body.DomainID)); err != nil {
		auditThrottled(nil, r, auditSelfEvent(action, user, data.AuditDetails{"reason": "mailFailed"}), intf.AuditOutcomeFailed)
		return newError(err)

	} else {
		// Record the request once the email is on its way
		auditThrottled(nil, r, auditSelfEvent(action, user, nil), intf.AuditOutcomeSuccess)
	}

	// Succeeded (or no user found)
	return api_general.NewAuthPwdResetSendEmailNoContent()
}

func AuthSignup(params api_general.AuthSignupParams) middleware.Responder {
	// Verify new users are allowed
	if errm := Verifier.LocalSignupEnabled(nil); errm != nil {
		return errm
	}

	// Verify the CAPTCHA, if required, before anything that could tell whether the email is registered
	email := data.EmailPtrToString(params.Body.Email)
	check := CaptchaCheck{
		Action:        svc.CaptchaActionSignup,
		IfUnavailable: CaptchaFailClosed,
		Audit:         captchaAuditEmail(email),
	}
	if _, errm := Verifier.CaptchaPassed(params.HTTPRequest, &check); errm != nil {
		return errm
	}

	// Verify no such email is registered yet
	if errm := Verifier.UserCanSignupWithEmail(email); errm != nil {
		return errm
	}

	// Create a new user
	user := data.NewUser(email, data.TrimmedString(params.Body.Name)).
		WithLangFromReq(params.HTTPRequest).
		WithPassword(data.PasswordPtrToString(params.Body.Password)).
		WithSignup(params.HTTPRequest, "", !config.ServerConfig.Logging.FullIPs)

	// If it's the first registered LOCAL user, make them a superuser
	if cnt, err := svc.Services.UserService(nil).CountUsers(true, true, false, true, false); err != nil {
		return newError(err)
	} else if cnt == 0 {
		user.WithConfirmed(true).IsSuperuser = true
		logger.Infof("%s is made a superuser", user)

		// If no operational mailer is configured, or confirmation is switched off in the config, mark the user
		// confirmed right away
	} else if !util.TheMailer.Operational() ||
		!svc.Services.DynConfigService().GetBool(data.ConfigKeyAuthSignupConfirmUser) {
		user.WithConfirmed(true)
	}

	// Sign-up the new user
	var attr intf.AttrValues
	if errm := svc.Services.WithTxEx(func(tx *persistence.DatabaseTx) *exmodels.Error {
		if e := signupUser(tx, user, nil, params.HTTPRequest); e != nil {
			return e
		}

		// Fetch the user's attributes
		var err error
		if attr, err = svc.Services.UserAttrStore(tx).GetAll(&user.ID); err != nil {
			return newError(err)
		}
		return nil
	}); errm != nil {
		return errm
	}

	// Update the user's avatar, if necessary, after the transaction is committed
	updateUserGravatar(user)

	// Succeeded
	//goland:noinspection GoMaybeNil
	return api_general.NewAuthSignupOK().WithPayload(user.ToPrincipal(attr, nil))
}

// authCreateLoginToken creates and returns a new token with the "login" scope. If ownerID == nil, an anonymous token is
// returned
func authCreateLoginToken(ownerID *uuid.UUID) (*data.Token, error) {
	// Create a new, anonymous token
	if t, err := data.NewToken(ownerID, data.TokenScopeLogin, util.AuthSessionDuration, false); err != nil {
		return nil, err

		// Persist the token
	} else if err := svc.Services.TokenService(nil).Create(t); err != nil {
		return nil, err

	} else {
		// Succeeded
		return t, nil
	}
}

// authAddUserSessionToResponse returns a responder that sets a session cookie for the given session and user
func authAddUserSessionToResponse(resp PrincipalResponder, user *data.User, us *data.UserSession) middleware.Responder {
	// Fetch the user's attributes
	attr, err := svc.Services.UserAttrStore(nil).GetAll(&user.ID)
	if err != nil {
		return newError(err)
	}

	// Set the principal as the responder's payload
	//goland:noinspection GoMaybeNil
	resp.SetPayload(user.ToPrincipal(attr, nil))

	// Respond with the session cookie
	return NewCookieResponder(resp).
		WithCookie(
			util.CookieNameUserSession,
			us.EncodeIDs(),
			"/",
			util.UserSessionDuration,
			true,
			http.SameSiteLaxMode)
}

// verifyLocalLogin checks the credentials of a local user logging in to the given domain (nil for the Administration UI)
// with their email and password, including the CAPTCHA the account may require, and returns the user. In case of error
// an error responder is returned. It's to be called before a transaction is opened for the login itself (see
// loginUser()): none of it needs one, while the CAPTCHA verification may take a remote call, and failures pause for a
// random while, neither of which should keep a database connection busy
func verifyLocalLogin(email, password string, domain *data.Domain, req *http.Request) (*data.User, *exmodels.Error) {
	var host string
	if domain != nil {
		host = domain.Host
	}

	// Find the user
	user, err := svc.Services.UserService(nil).FindUserByEmail(email)
	if errors.Is(err, svc.ErrNotFound) {
		// No such user: record the attempt under the email it was made with, readable by superusers only
		auditThrottled(
			nil,
			req,
			&svc.AuditEvent{
				Action:     "auth.loginFailed",
				ObjectType: intf.AuditObjectUser,
				ObjectName: email,
				Details:    auditLoginFailedDetails("unknownUser", host),
			},
			intf.AuditOutcomeFailed)
		util.RandomSleep(util.WrongAuthDelayMin, util.WrongAuthDelayMax)
		return nil, exmodels.ErrorInvalidCredentials
	} else if err == nil && !user.IsLocal() {
		auditThrottled(
			nil,
			req,
			auditSelfEvent("auth.loginFailed", user, auditLoginFailedDetails("notLocal", host)),
			intf.AuditOutcomeFailed)
		util.RandomSleep(util.WrongAuthDelayMin, util.WrongAuthDelayMax)
		return nil, exmodels.ErrorInvalidCredentials
	} else if err != nil {
		return nil, newError(err)
	}

	// An account that has had a number of failed attempts may require solving a CAPTCHA, before the password is even
	// looked at. A missing or wrong solution doesn't count as a failed attempt. Attempts with an unknown email can't be
	// counted, so they never get a challenge. That tells a known account from an unknown one, but so does signing up.
	// The check fails open when the provider is unavailable: the failed attempts only reset on a successful login, so
	// failing closed would keep every account past the threshold, superusers who could fix the CAPTCHA included, out
	// until the provider is back. Logging in creates nothing, and the lockout still limits password guessing meanwhile
	check := CaptchaCheck{
		Domain:        domain,
		Action:        svc.CaptchaActionLogin,
		LoginUser:     user,
		IfUnavailable: CaptchaFailOpen,
		Audit:         captchaAuditUser(user),
	}
	if domain != nil {
		check.Audit = captchaAuditDomain(domain)
	}
	if _, errm := Verifier.CaptchaPassed(req, &check); errm != nil {
		return nil, errm
	}

	// Verify the provided password
	if !user.VerifyPassword(password) {
		// Wrong password. Register the failed login attempt, locking the user out if they exhausted the allowed ones
		// in the database
		lockedNow, err := svc.Services.UserService(nil).
			RegisterLoginFailure(user, svc.Services.DynConfigService().GetInt(data.ConfigKeyAuthLoginLocalMaxAttempts))
		if err != nil {
			logger.Warningf("Failed to register a failed login attempt of user %s: %v", &user.ID, err)
		}

		// Record the attempt, and the lockout if it caused one, throttled
		d := auditLoginFailedDetails("wrongPassword", host)
		d["attempts"] = user.FailedLoginAttempts
		auditThrottled(nil, req, auditSelfEvent("auth.loginFailed", user, d), intf.AuditOutcomeFailed)
		if lockedNow {
			auditDetached(
				nil,
				req,
				auditSelfEvent("user.lock", user, data.AuditDetails{"attempts": user.FailedLoginAttempts}),
				intf.AuditOutcomeSuccess)
		}

		// Pause for a random while
		util.RandomSleep(util.WrongAuthDelayMin, util.WrongAuthDelayMax)
		return nil, exmodels.ErrorInvalidCredentials
	}

	// Succeeded
	return user, nil
}

// loginUser verifies the user is allowed to authenticate, logs the given user in, and returns a new user session. In
// case of error an error responder is returned
func loginUser(tx *persistence.DatabaseTx, user *data.User, host string, req *http.Request) (*data.UserSession, *exmodels.Error) {
	// Verify the user is allowed to log in
	if errm := svc.Services.AuthService(tx).UserCanAuthenticate(user, true); errm != nil {
		// Audit-log the denial, in an own transaction, and throttled
		auditThrottled(nil, req, auditSelfEvent("auth.loginFailed", user, auditLoginFailedDetails(errm.ID, host)), intf.AuditOutcomeDenied)
		return nil, errm
	}

	// Create a new session
	us := data.NewUserSession(&user.ID, host, req, !config.ServerConfig.Logging.FullIPs)
	if err := svc.Services.UserService(tx).CreateUserSession(us); err != nil {
		return nil, newError(err)
	}

	// Update the user's last login timestamp
	if err := svc.Services.UserService(tx).UpdateLoginLocked(user.WithLastLogin(true)); err != nil {
		return nil, newError(err)
	}

	// Record the action
	if err := audit(tx, user, req, auditSelfEvent("auth.login", user, auditLoginDetails(user, host))); err != nil {
		return nil, newError(err)
	}

	// Succeeded
	return us, nil
}

// pwdResetDomain returns the domain whose website the given user requested a password reset from, or nil if there's none.
// Anyone can request a reset for any email, so the domain only counts if the user has already joined it. A failure isn't
// reported: it merely makes the email a generic one, and must not tell the requester anything about the user
func pwdResetDomain(user *data.User, domainID strfmt.UUID) *data.Domain {
	id := data.OptionalUUIDOf(domainID)
	if id == nil {
		return nil
	}
	if _, du, err := svc.Services.UserService(nil).FindDomainUserByID(&user.ID, id); err != nil || du == nil {
		return nil
	}
	d, err := svc.Services.DomainService(nil).FindByID(id)
	if err != nil {
		return nil
	}
	return d
}

// signupUser saves the given user registering with the given HTTP request, and runs post-signup tasks. domain is the one a
// commenter signs up on, nil for a sign-up in the Administration UI
func signupUser(tx *persistence.DatabaseTx, user *data.User, domain *data.Domain, r *http.Request) *exmodels.Error {
	// Save the new user
	if err := svc.Services.UserService(tx).Create(user); err != nil {
		return newError(err)
	}

	// Record the action. Nobody is signed in yet, so it's an anonymous requester's
	if err := audit(tx, nil, r, auditSelfEvent("user.create", user, auditSignupDetails(user, auditURLHost(user.SignupURL)))); err != nil {
		return newError(err)
	}

	// Send a confirmation email if needed
	if errm := sendConfirmationEmail(tx, user, domain); errm != nil {
		return errm
	}

	// Succeeded
	return nil
}
