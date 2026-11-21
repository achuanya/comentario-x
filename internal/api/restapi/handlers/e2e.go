package handlers

import (
	"crypto/hmac"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"plugin"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/go-openapi/runtime"
	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_e2e"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/intf"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

// Global e2e handler instance (only in e2e testing mode)
var e2eHandler intf.End2EndHandler

// e2eSink is the global webhook sink instance (only in e2e testing mode)
var e2eSink = &e2eWebhookSink{}

// e2eWebhookDelivery is a single delivery captured by the webhook sink
type e2eWebhookDelivery struct {
	headers  map[string]string // Request headers, with the header names in their canonical form
	body     string            // Raw request body, as received
	sigValid bool              // Whether the signature checks out against the target webhook's secret
}

// e2eWebhookSink records the webhook deliveries it receives, so that a test can assert on them. It stands in for the
// third-party server a webhook would point at in production
type e2eWebhookSink struct {
	mu         sync.Mutex
	deliveries []*e2eWebhookDelivery
}

// add records a received delivery
func (s *e2eWebhookSink) add(d *e2eWebhookDelivery) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deliveries = append(s.deliveries, d)
}

// clear removes all recorded deliveries
func (s *e2eWebhookSink) clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deliveries = nil
}

// list returns all recorded deliveries, in the order of their arrival
func (s *e2eWebhookSink) list() []*e2eWebhookDelivery {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.deliveries)
}

// e2eApp is an End2EndApp implementation, which links this app to the e2e plugin
type e2eApp struct {
	logger *logging.Logger
}

func (a *e2eApp) SetMailer(mailer intf.Mailer) {
	util.TheMailer = mailer
}

func (a *e2eApp) SetVersionService(s intf.VersionService) {
	svc.Services.SetVersionService(s)
}

func (a *e2eApp) LogError(fmt string, args ...any) {
	a.logger.Errorf(fmt, args...)
}

func (a *e2eApp) LogInfo(fmt string, args ...any) {
	a.logger.Infof(fmt, args...)
}

func (a *e2eApp) LogWarning(fmt string, args ...any) {
	a.logger.Warningf(fmt, args...)
}

func (a *e2eApp) RecreateDBSchema(seedSQL string) error {
	return svc.Services.E2eRecreateDBSchema(seedSQL)
}

func (a *e2eApp) XSRFSafePaths() intf.PathRegistry {
	return util.XSRFSafePaths
}

// E2eConfigure configures the app to run in the end-2-end testing mode
func E2eConfigure(api *operations.ComentarioAPI) error {
	// Get the plugin path
	p, err := os.Executable()
	if err != nil {
		return err
	}
	pluginFile := path.Join(path.Dir(p), "comentario-e2e.so")

	// Load the e2e plugin
	logger.Infof("Loading e2e plugin %q", pluginFile)
	plug, err := plugin.Open(pluginFile)
	if err != nil {
		return err
	}

	// Look up the handler
	h, err := plug.Lookup("Handler")
	if err != nil {
		return err
	}

	// Fetch the service interface (hPtr is a pointer, because Lookup always returns a pointer to symbol)
	hPtr, ok := h.(*intf.End2EndHandler)
	if !ok {
		return fmt.Errorf("symbol Handler from plugin %s doesn't implement End2EndHandler", pluginFile)
	}

	// Configure API endpoints
	e2eHandler = *hPtr
	api.APIE2eE2eConfigDynamicUpdateHandler = api_e2e.E2eConfigDynamicUpdateHandlerFunc(E2eConfigDynamicUpdate)
	api.APIE2eE2eConfigStaticCaptchaUpdateHandler = api_e2e.E2eConfigStaticCaptchaUpdateHandlerFunc(E2eConfigStaticCaptchaUpdate)
	api.APIE2eE2eConfigStaticPageViewStatsUpdateHandler = api_e2e.E2eConfigStaticPageViewStatsUpdateHandlerFunc(E2eConfigStaticPageViewStatsUpdate)
	api.APIE2eE2eConfigVersionLatestReleaseUpdateHandler = api_e2e.E2eConfigVersionLatestReleaseUpdateHandlerFunc(E2eConfigVersionLatestReleaseUpdate)
	api.APIE2eE2eDomainPatchHandler = api_e2e.E2eDomainPatchHandlerFunc(E2eDomainPatch)
	api.APIE2eE2eDomainConfigUpdateHandler = api_e2e.E2eDomainConfigUpdateHandlerFunc(E2eDomainConfigUpdate)
	api.APIE2eE2eDomainUpdateAttrsHandler = api_e2e.E2eDomainUpdateAttrsHandlerFunc(E2eDomainUpdateAttrs)
	api.APIE2eE2eDomainUpdateIdpsHandler = api_e2e.E2eDomainUpdateIdpsHandlerFunc(E2eDomainUpdateIdps)
	api.APIE2eE2eDomainUpdateExtensionsHandler = api_e2e.E2eDomainUpdateExtensionsHandlerFunc(E2eDomainUpdateExtensions)
	api.APIE2eE2eMailsGetHandler = api_e2e.E2eMailsGetHandlerFunc(E2eMailsGet)
	api.APIE2eE2eOAuthFederatedLoginHandler = api_e2e.E2eOAuthFederatedLoginHandlerFunc(E2eOAuthFederatedLogin)
	api.APIE2eE2eOAuthSSONonInteractiveHandler = api_e2e.E2eOAuthSSONonInteractiveHandlerFunc(E2eOAuthSSONonInteractive)
	api.APIE2eE2eResetHandler = api_e2e.E2eResetHandlerFunc(E2eReset)
	api.APIE2eE2eUserUpdateAttrsHandler = api_e2e.E2eUserUpdateAttrsHandlerFunc(E2eUserUpdateAttrs)
	api.APIE2eE2eConfigStaticWebhooksUpdateHandler = api_e2e.E2eConfigStaticWebhooksUpdateHandlerFunc(E2eConfigStaticWebhooksUpdate)
	api.APIE2eE2eWebhookSinkHandler = api_e2e.E2eWebhookSinkHandlerFunc(E2eWebhookSink)
	api.APIE2eE2eCaptchaSiteverifyHandler = api_e2e.E2eCaptchaSiteverifyHandlerFunc(E2eCaptchaSiteverify)
	api.APIE2eE2eWebhooksGetHandler = api_e2e.E2eWebhooksGetHandlerFunc(E2eWebhooksGet)
	api.APIE2eE2eStateGetHandler = api_e2e.E2eStateGetHandlerFunc(E2eStateGet)
	api.APIE2eE2eDomainGetHandler = api_e2e.E2eDomainGetHandlerFunc(E2eDomainGet)
	api.APIE2eE2eUserGetAttrsHandler = api_e2e.E2eUserGetAttrsHandlerFunc(E2eUserGetAttrs)

	// Reduce delays during end-2-end tests
	util.WrongAuthDelayMin = 0
	util.WrongAuthDelayMax = 0

	// Let webhooks target the sink, which lives on this very (plain-HTTP, loopback) instance
	e2eWebhookConfigReset()

	// Succeeded
	return nil
}

// E2eConsoleHandler returns a middleware serving the e2e console page at the "e2e/" path under the base URL
func E2eConsoleHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet || r.Method == http.MethodHead {
			if ok, p := config.ServerConfig.PathOfBaseURL(r.URL.Path); ok {
				switch p {
				case "e2e":
					http.Redirect(w, r, r.URL.Path+"/", http.StatusMovedPermanently)
					return
				case "e2e/":
					h := w.Header()
					h.Set("Content-Type", "text/html; charset=utf-8")
					h.Set("Cache-Control", "no-store")
					_, _ = w.Write(e2eHandler.ConsoleHTML())
					return
				}
			}
		}
		next.ServeHTTP(w, r)
	})
}

// E2eInit initialises the e2e plugin
func E2eInit() error {
	// Make CAPTCHA challenges cheap to solve, and accept the pass token. It's only possible once the services are
	// initialised
	if err := e2eCaptchaConfigReset(); err != nil {
		return err
	}

	return e2eHandler.Init(&e2eApp{logger: logging.MustGetLogger("e2e")})
}

func E2eCaptchaSiteverify(params api_e2e.E2eCaptchaSiteverifyParams) middleware.Responder {
	// The solution consists of a verdict, optionally followed by key=value pairs: "pass;hostname=example.com;score=0.1"
	verdict, rest, _ := strings.Cut(conv.Value(params.Response), ";")
	r := &api_e2e.E2eCaptchaSiteverifyOKBody{Hostname: "localhost", Score: 0.9}
	for kv := range strings.SplitSeq(rest, ";") {
		k, v, _ := strings.Cut(kv, "=")
		switch k {
		case "hostname":
			r.Hostname = v
		case "action":
			r.Action = v
		case "score":
			r.Score, _ = strconv.ParseFloat(v, 64)
		}
	}

	// Pronounce the verdict
	switch {
	case conv.Value(params.Secret) == "":
		r.ErrorCodes = []string{"missing-input-secret"}
	case verdict == "pass":
		r.Success = true
	case verdict == "down":
		return api_e2e.NewE2eCaptchaSiteverifyInternalServerError()
	case verdict == "badsecret":
		r.ErrorCodes = []string{"invalid-input-secret"}
	default:
		r.ErrorCodes = []string{"invalid-input-response"}
	}
	return api_e2e.NewE2eCaptchaSiteverifyOK().WithPayload(r)
}

func E2eConfigDynamicUpdate(params api_e2e.E2eConfigDynamicUpdateParams) middleware.Responder {
	// Update the config
	if err := svc.Services.DynConfigService().Update(nil, data.DynConfigDTOsToMap(params.Body)); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eConfigDynamicUpdateNoContent()
}

func E2eConfigStaticCaptchaUpdate(params api_e2e.E2eConfigStaticCaptchaUpdateParams) middleware.Responder {
	// Override the settings, leaving out the ones the request doesn't mention
	var maxNumber *int
	if v := params.Body.MaxNumber; v != nil {
		maxNumber = new(int(*v))
	}
	if err := captchaE2e().E2eSetup(maxNumber, params.Body.PassToken, params.Body.VerifyURL); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eConfigStaticCaptchaUpdateNoContent()
}

func E2eConfigStaticPageViewStatsUpdate(params api_e2e.E2eConfigStaticPageViewStatsUpdateParams) middleware.Responder {
	// Override the statically configured setting
	config.ServerConfig.Stats.DisablePageViews = !*params.Body.Enabled

	// Succeeded
	return api_e2e.NewE2eConfigStaticPageViewStatsUpdateNoContent()
}

func E2eConfigStaticWebhooksUpdate(params api_e2e.E2eConfigStaticWebhooksUpdateParams) middleware.Responder {
	// Override the statically configured settings, leaving out the ones the request doesn't mention
	whCfg := &config.ServerConfig.Webhooks
	if v := params.Body.MaxPerMinute; v != nil {
		whCfg.MaxPerMinute = int(*v)
	}
	if v := params.Body.MaxFailStreak; v != nil {
		whCfg.MaxFailStreak = int(*v)
	}
	if v := params.Body.MaxFailDays; v != nil {
		whCfg.MaxFailDays = int(*v)
	}
	if v := params.Body.MaxPerDomain; v != nil {
		whCfg.MaxPerDomain = int(*v)
	}
	if v := params.Body.AllowInsecure; v != nil {
		whCfg.AllowInsecure = *v
	}
	if v := params.Body.AllowPrivateTargets; v != nil {
		whCfg.AllowPrivateTargets = *v
	}

	// Succeeded
	return api_e2e.NewE2eConfigStaticWebhooksUpdateNoContent()
}

func E2eConfigVersionLatestReleaseUpdate(params api_e2e.E2eConfigVersionLatestReleaseUpdateParams) middleware.Responder {
	// Update the mocked version
	e2eHandler.SetLatestRelease(params.Body.Name, params.Body.Version, params.Body.PageURL)

	// Succeeded
	return api_e2e.NewE2eConfigVersionLatestReleaseUpdateNoContent()
}

func E2eDomainGet(params api_e2e.E2eDomainGetParams) middleware.Responder {
	// Load the domain
	d, errm := domainGet(params.UUID)
	if errm != nil {
		return errm
	}

	// Fetch its configuration, IdPs, extensions, and attributes
	cfg, err := svc.Services.DomainConfigService(nil).GetAll(&d.ID)
	if err != nil {
		return newError(err)
	}
	idps, err := svc.Services.DomainService(nil).ListDomainFederatedIdPs(&d.ID)
	if err != nil {
		return newError(err)
	}
	exts, err := svc.Services.DomainService(nil).ListDomainExtensions(&d.ID)
	if err != nil {
		return newError(err)
	}
	attrs, err := svc.Services.DomainAttrStore(nil).GetAll(&d.ID)
	if err != nil {
		return newError(err)
	}

	// Succeeded. Make sure the lists come out as arrays even when empty
	extDTOs := data.SliceToDTOs[*data.DomainExtension, *models.DomainExtension](exts)
	if extDTOs == nil {
		extDTOs = []*models.DomainExtension{}
	}
	if idps == nil {
		idps = []models.FederatedIdpID{}
	}
	return api_e2e.NewE2eDomainGetOK().WithPayload(&api_e2e.E2eDomainGetOKBody{
		Attributes:      attrs,
		Configuration:   cfg.ToDTO(),
		Domain:          d.ToDTO(),
		Extensions:      extDTOs,
		FederatedIdpIds: idps,
	})
}

func E2eDomainPatch(params api_e2e.E2eDomainPatchParams) middleware.Responder {
	// Load the domain
	domain, errm := domainGet(params.UUID)
	if errm != nil {
		return errm
	}

	// Convert the domain into a DTO model
	dto := domain.ToDTO()

	// Patch the DTO using the provided JSON
	if params.HTTPRequest.Body == nil {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("body is required")
	}
	//goland:noinspection GoUnhandledErrorResult
	defer params.HTTPRequest.Body.Close()
	if body, err := io.ReadAll(params.HTTPRequest.Body); err != nil {
		return exmodels.ErrorInvalidInputData.WithDetails(err.Error())
	} else if err := json.Unmarshal(body, &dto); err != nil {
		return exmodels.ErrorInvalidPropertyValue.WithDetails(err.Error())
	}

	// Save the changes back into the DB
	domain.FromDTO(dto)
	if err := svc.Services.DomainService(nil).Update(domain); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eDomainPatchNoContent()
}

func E2eDomainConfigUpdate(params api_e2e.E2eDomainConfigUpdateParams) middleware.Responder {
	// Parse domain ID
	domainID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Update the domain setting
	if err := svc.Services.DomainConfigService(nil).Update(domainID, nil, data.DynConfigDTOsToMap(params.Body)); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eDomainConfigUpdateNoContent()
}

func E2eDomainUpdateAttrs(params api_e2e.E2eDomainUpdateAttrsParams) middleware.Responder {
	// Parse domain ID
	domainID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Update the attributes
	if err := svc.Services.DomainAttrStore(nil).Set(domainID, *params.Body.Values); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eDomainUpdateAttrsNoContent()
}

func E2eDomainUpdateExtensions(params api_e2e.E2eDomainUpdateExtensionsParams) middleware.Responder {
	// Parse domain ID
	domainID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Replace the extensions
	exts := make([]*data.DomainExtension, len(params.Body))
	for i, e := range params.Body {
		exts[i] = &data.DomainExtension{ID: e.ID, Config: e.Config}
	}
	if err := svc.Services.DomainService(nil).SaveExtensions(domainID, exts); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eDomainUpdateExtensionsNoContent()
}

func E2eDomainUpdateIdps(params api_e2e.E2eDomainUpdateIdpsParams) middleware.Responder {
	// Parse domain ID
	domainID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Update the list of IdPs
	if err := svc.Services.DomainService(nil).SaveIdPs(domainID, params.Body); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eDomainUpdateIdpsNoContent()
}

func E2eMailsGet(api_e2e.E2eMailsGetParams) middleware.Responder {
	// Convert the emails into an API model
	mails := e2eHandler.Mails()
	items := make([]*api_e2e.E2eMailsGetOKBodyItems0, len(mails))
	for i, m := range mails {
		items[i] = &api_e2e.E2eMailsGetOKBodyItems0{
			Body:       m.Body,
			EmbedFiles: m.EmbedFiles,
			Headers:    m.Headers,
			Succeeded:  m.Succeeded,
		}
	}
	return api_e2e.NewE2eMailsGetOK().WithPayload(items)
}

func E2eOAuthFederatedLogin(params api_e2e.E2eOAuthFederatedLoginParams) middleware.Responder {
	// Fetch the user
	u, errm := userGet(params.UUID)
	if errm != nil {
		return errm
	}

	// Check it's a federated user
	if u.FederatedSSO {
		return exmodels.ErrorNotAllowed.WithDetails("is an SSO user").WithStatus(http.StatusUnauthorized)
	}
	if !u.FederatedIdP.Valid || u.FederatedIdP.String == "" {
		return exmodels.ErrorNotAllowed.WithDetails("not a federated user").WithStatus(http.StatusUnauthorized)
	}

	// Check the provider
	if _, errm := Verifier.FederatedIdProvider(models.FederatedIdpID(u.FederatedIdP.String)); errm != nil {
		return errm
	}

	// Verify the user can log in and create a new session
	var us *data.UserSession
	if errm := svc.Services.WithTxEx(func(tx *persistence.DatabaseTx) *exmodels.Error {
		var e *exmodels.Error
		us, e = loginUser(tx, u, "", params.HTTPRequest)
		return e
	}); errm != nil {
		return errm
	}

	// Update the user's avatar, if necessary, after the transaction is committed
	updateUserGravatar(u)

	// Succeeded. Return a principal and a session cookie
	return authAddUserSessionToResponse(api_e2e.NewE2eOAuthFederatedLoginOK(), u, us)
}

func E2eOAuthSSONonInteractive(params api_e2e.E2eOAuthSSONonInteractiveParams) middleware.Responder {
	// Load the domain
	domain, errm := domainGet(params.UUID)
	if errm != nil {
		return errm
	}

	// Verify domain SSO config
	if errm := Verifier.DomainSSOConfig(domain); errm != nil {
		return errm
	}

	// Parse the token
	token, err := hex.DecodeString(params.Token)
	if err != nil {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("token")
	}

	// Parse the HMAC
	tokenHMAC, err := hex.DecodeString(params.Hmac)
	if err != nil {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("hmac")
	}

	secBytes, err := domain.SSOSecretBytes()
	if err != nil {
		return newError(fmt.Errorf("failed to decode SSO secret for %s: %w", domain, err))
	} else if secBytes == nil {
		return newError(fmt.Errorf("SSO secret not set for %s", domain))
	}

	// Verify the token signature
	if !hmac.Equal(tokenHMAC, util.HMACSign(token, secBytes)) {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("HMAC signature doesn't check out")
	}

	// Make a fake payload
	payload := &ssoPayload{
		Token: hex.EncodeToString(token),
		Email: "john.doe.sso@comentario.app",
		Name:  "John Doe",
		Role:  string(models.DomainUserRoleModerator),
	}
	payloadBytes, err := json.Marshal(payload)
	if err != nil {
		return newError(err)
	}

	// Calculate the callback URL, including the payload and its HMAC signature
	u := config.ServerConfig.ParsedBaseURL().JoinPath(util.APIPath, "oauth/sso/callback")
	q := u.Query()
	q.Set("payload", hex.EncodeToString(payloadBytes))
	q.Set("hmac", hex.EncodeToString(util.HMACSign(payloadBytes, secBytes)))
	u.RawQuery = q.Encode()

	// Succeeded
	return api_e2e.NewE2eOAuthSSONonInteractiveFound().WithLocation(u.String())
}

func E2eWebhookSink(params api_e2e.E2eWebhookSinkParams) middleware.Responder {
	// Read the request body
	var body []byte
	if params.HTTPRequest.Body != nil {
		//goland:noinspection GoUnhandledErrorResult
		defer params.HTTPRequest.Body.Close()
		body, _ = io.ReadAll(params.HTTPRequest.Body)
	}

	// Flatten the request headers, keeping the first value of each
	headers := map[string]string{}
	for k, v := range params.HTTPRequest.Header {
		if len(v) > 0 {
			headers[k] = v[0]
		}
	}

	// Record the delivery
	e2eSink.add(&e2eWebhookDelivery{
		headers:  headers,
		body:     string(body),
		sigValid: e2eWebhookVerifySignature(headers, body),
	})

	// Respond as the test asked us to
	status := http.StatusOK
	if params.Status != nil {
		status = int(*params.Status)
	}
	retryAfter := ""
	if params.RetryAfter != nil {
		retryAfter = *params.RetryAfter
	}
	return &e2eSinkResponder{status: status, retryAfter: retryAfter}
}

func E2eWebhooksGet(api_e2e.E2eWebhooksGetParams) middleware.Responder {
	// Convert the recorded deliveries into an API model
	ds := e2eSink.list()
	items := make([]*api_e2e.E2eWebhooksGetOKBodyItems0, len(ds))
	for i, d := range ds {
		items[i] = &api_e2e.E2eWebhooksGetOKBodyItems0{
			Body:           d.body,
			Headers:        d.headers,
			SignatureValid: d.sigValid,
		}
	}
	return api_e2e.NewE2eWebhooksGetOK().WithPayload(items)
}

func E2eReset(api_e2e.E2eResetParams) middleware.Responder {
	// Undo any on-the-fly static config overrides (page views are always enabled in the e2e mode)
	config.ServerConfig.Stats.DisablePageViews = false
	e2eWebhookConfigReset()
	if err := e2eCaptchaConfigReset(); err != nil {
		logger.Errorf("E2eReset failed: %v", err)
		return exmodels.ErrorUnknown
	}

	// Discard the deliveries recorded by the webhook sink, and the dispatcher's rate limiting counters
	e2eSink.clear()
	svc.Services.WebhookDispatcher().ResetRateLimits()

	// Discard the failed sign-in attempts counted by the audit throttle
	svc.Services.AuditService(nil).ResetThrottle()

	if err := e2eHandler.HandleReset(); err != nil {
		logger.Errorf("E2eReset failed: %v", err)
		return exmodels.ErrorUnknown
	}
	return api_e2e.NewE2eResetNoContent()
}

func E2eStateGet(api_e2e.E2eStateGetParams) middleware.Responder {
	// Collect the static overrides
	maxNumber, passToken, verifyURL := captchaE2e().E2eState()
	whCfg := &config.ServerConfig.Webhooks
	r := &api_e2e.E2eStateGetOKBody{
		Captcha: &api_e2e.E2eStateGetOKBodyCaptcha{
			MaxNumber: int64(maxNumber),
			PassToken: passToken,
			VerifyURL: verifyURL,
		},
		Webhooks: &api_e2e.E2eStateGetOKBodyWebhooks{
			AllowInsecure:       whCfg.AllowInsecure,
			AllowPrivateTargets: whCfg.AllowPrivateTargets,
			MaxFailDays:         int64(whCfg.MaxFailDays),
			MaxFailStreak:       int64(whCfg.MaxFailStreak),
			MaxPerDomain:        int64(whCfg.MaxPerDomain),
			MaxPerMinute:        int64(whCfg.MaxPerMinute),
		},
		PageViewStats: &api_e2e.E2eStateGetOKBodyPageViewStats{Enabled: !config.ServerConfig.Stats.DisablePageViews},
		Domains:       []*api_e2e.E2eStateGetOKBodyDomainsItems0{},
		Users:         []*api_e2e.E2eStateGetOKBodyUsersItems0{},
	}
	if rm := svc.Services.VersionService().LatestRelease(); rm != nil {
		r.LatestRelease = &models.ReleaseMetadata{Name: rm.Name(), Version: rm.Version(), PageURL: rm.PageURL()}
	}

	// List all domains
	domains, _, err := svc.Services.DomainService(nil).ListByDomainUser(nil, nil, true, false, "", "host", data.SortAsc, -1)
	if err != nil {
		return newError(err)
	}
	for _, d := range domains {
		r.Domains = append(r.Domains, &api_e2e.E2eStateGetOKBodyDomainsItems0{
			ID:   strfmt.UUID(d.ID.String()),
			Host: d.Host,
			Name: d.Name,
		})
	}

	// List all users
	users, err := svc.Services.UserService(nil).List("", "email", data.SortAsc, -1)
	if err != nil {
		return newError(err)
	}
	for _, u := range users {
		// Skip system accounts, such as the anonymous user
		if u.SystemAccount {
			continue
		}
		r.Users = append(r.Users, &api_e2e.E2eStateGetOKBodyUsersItems0{
			ID:           strfmt.UUID(u.ID.String()),
			Email:        u.Email,
			Name:         u.Name,
			FederatedIDP: u.FederatedIdP.String,
			Superuser:    u.IsSuperuser,
		})
	}

	// Succeeded
	return api_e2e.NewE2eStateGetOK().WithPayload(r)
}

// e2eCaptchaConfigReset restores the CAPTCHA settings to their e2e defaults: proof-of-work challenges that take next
// to no time to solve, a token, "pass", that is accepted as a solution of any of them, and the solutions of the other
// providers verified by the stand-in siteverify endpoint
func e2eCaptchaConfigReset() error {
	return captchaE2e().E2eSetup(new(1000), new("pass"), new(config.ServerConfig.URLForAPI("e2e/captcha/siteverify", nil)))
}

// captchaE2e returns the e2e part of the CAPTCHA service
func captchaE2e() svc.CaptchaE2e {
	return svc.Services.CaptchaService().(svc.CaptchaE2e)
}

// e2eWebhookConfigReset restores the webhook settings to their e2e defaults, which differ from the production ones in
// that the sink — a plain-HTTP endpoint on the loopback interface — is a legal target
func e2eWebhookConfigReset() {
	whCfg := &config.ServerConfig.Webhooks
	whCfg.AllowInsecure = true
	whCfg.AllowPrivateTargets = true
	whCfg.MaxPerDomain = 10
	whCfg.MaxPerMinute = 120
	whCfg.MaxFailStreak = 20
	whCfg.MaxFailDays = 7
}

// e2eWebhookVerifySignature recomputes the signature of a delivery received by the sink and returns whether it matches
// the one in the headers. The secret comes from the webhook the payload names, so a test can assert the signature is
// right without having to do HMAC in the browser
func e2eWebhookVerifySignature(headers map[string]string, body []byte) bool {
	// Extract the webhook ID from the payload
	var p struct {
		WebhookID string `json:"webhookId"`
	}
	if err := json.Unmarshal(body, &p); err != nil {
		return false
	}
	id, err := uuid.Parse(p.WebhookID)
	if err != nil {
		return false
	}

	// Fetch the webhook, which is the only place its secret is available from
	w, err := svc.Services.WebhookService(nil).FindByID(&id)
	if err != nil {
		return false
	}

	// Recompute the signature over the received timestamp and body
	ts, err := strconv.ParseInt(headers["X-Comentario-Timestamp"], 10, 64)
	if err != nil {
		return false
	}
	sig, err := w.Sign(ts, body)
	if err != nil {
		return false
	}
	return hmac.Equal([]byte(sig), []byte(headers["X-Comentario-Signature"]))
}

//----------------------------------------------------------------------------------------------------------------------

// e2eSinkResponder is an implementation of middleware.Responder that lets the webhook sink respond with any status the
// test asks for, which the generated responders can't
type e2eSinkResponder struct {
	status     int    // HTTP status code to respond with
	retryAfter string // Value for the Retry-After header, if any
}

func (r *e2eSinkResponder) WriteResponse(w http.ResponseWriter, _ runtime.Producer) {
	w.Header().Set("Content-Type", "application/json")
	if r.retryAfter != "" {
		w.Header().Set("Retry-After", r.retryAfter)
	}
	w.WriteHeader(r.status)
	_, _ = w.Write([]byte(`{"received":true}`))
}

//----------------------------------------------------------------------------------------------------------------------

func E2eUserGetAttrs(params api_e2e.E2eUserGetAttrsParams) middleware.Responder {
	// Parse user ID
	userID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Fetch the attributes
	attrs, err := svc.Services.UserAttrStore(nil).GetAll(userID)
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eUserGetAttrsOK().WithPayload(&api_e2e.E2eUserGetAttrsOKBody{Values: attrs})
}

func E2eUserUpdateAttrs(params api_e2e.E2eUserUpdateAttrsParams) middleware.Responder {
	// Parse domain ID
	userID, errm := parseUUID(params.UUID)
	if errm != nil {
		return errm
	}

	// Update the attributes
	if err := svc.Services.UserAttrStore(nil).Set(userID, *params.Body.Values); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_e2e.NewE2eUserUpdateAttrsNoContent()
}
