package svc

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
)

const (
	siteverifyTimeout         = 5 * time.Second // How long to wait for a provider to verify a solution
	siteverifyMaxResponseSize = 64 * 1024       // Maximum size of a provider's response
	recaptcha3DefaultMinScore = 0.5             // Score below which a reCAPTCHA v3 solution is refused, unless configured otherwise
)

// siteverifyServerErrors is a set of the error codes a provider returns for a problem on the server's side (a missing
// or wrong secret, or the provider's own failure), as opposed to a wrong solution
var siteverifyServerErrors = map[string]bool{
	"missing-input-secret":    true,
	"invalid-input-secret":    true,
	"sitekey-secret-mismatch": true,
	"internal-error":          true,
}

// siteverifyResponse is the response of a provider's siteverify endpoint, a union of the properties Turnstile,
// hCaptcha, and reCAPTCHA return
type siteverifyResponse struct {
	Success    bool     `json:"success"`     // Whether the solution is valid
	Hostname   string   `json:"hostname"`    // Hostname of the page the challenge was solved on
	Action     string   `json:"action"`      // Action the challenge was solved for (Turnstile and reCAPTCHA v3)
	Score      *float64 `json:"score"`       // Likelihood the client is a human, from 0 to 1 (reCAPTCHA v3)
	ErrorCodes []string `json:"error-codes"` // Why the verification failed
}

// siteverifyProvider is a captchaProvider of a third-party service, whose solutions are verified by POSTing them to the
// service's siteverify endpoint. Turnstile, hCaptcha, and reCAPTCHA share the protocol, differing in the details
type siteverifyProvider struct {
	extID       models.DomainExtensionID // ID of the domain extension enabling the provider
	id          string                   // Provider ID
	key         *config.KeySecret        // Instance-level site key and secret
	defaultURL  string                   // URL of the provider's siteverify endpoint
	checkAction bool                     // Whether the response carries the action, which must match the protected one
	scored      bool                     // Whether the response carries a score, which must reach the minScore parameter
	sendSiteKey bool                     // Whether to send the site key along with the solution
	client      *http.Client             // Client making the requests
	mu          sync.RWMutex             // Guards verifyURL
	verifyURL   string                   // URL to use instead of defaultURL (only in e2e testing), empty for none
}

// newTurnstileProvider returns a new siteverifyProvider for Cloudflare Turnstile
func newTurnstileProvider(key *config.KeySecret) *siteverifyProvider {
	return &siteverifyProvider{
		extID:       models.DomainExtensionIDCloudflareDotTurnstile,
		id:          "turnstile",
		key:         key,
		defaultURL:  "https://challenges.cloudflare.com/turnstile/v0/siteverify",
		checkAction: true,
		client:      &http.Client{Timeout: siteverifyTimeout},
	}
}

// newHCaptchaProvider returns a new siteverifyProvider for hCaptcha. Its siteverify response carries no action (outside
// the Enterprise plan), so its tokens aren't bound to one: a token solved for one action passes for another. hCaptcha
// accepts each token only once, which limits that to a token per action
func newHCaptchaProvider(key *config.KeySecret) *siteverifyProvider {
	return &siteverifyProvider{
		extID:       models.DomainExtensionIDHcaptcha,
		id:          "hcaptcha",
		key:         key,
		defaultURL:  "https://api.hcaptcha.com/siteverify",
		sendSiteKey: true,
		client:      &http.Client{Timeout: siteverifyTimeout},
	}
}

// newRecaptcha2Provider returns a new siteverifyProvider for Google reCAPTCHA v2 (the "I'm not a robot" checkbox). Like
// hCaptcha's, its siteverify response carries no action, so its tokens aren't bound to one; Google accepts each token
// only once, which limits that to a token per action
func newRecaptcha2Provider(key *config.KeySecret) *siteverifyProvider {
	return &siteverifyProvider{
		extID:      models.DomainExtensionIDGoogleDotRecaptcha2,
		id:         "recaptcha2",
		key:        key,
		defaultURL: "https://www.google.com/recaptcha/api/siteverify",
		client:     &http.Client{Timeout: siteverifyTimeout},
	}
}

// newRecaptcha3Provider returns a new siteverifyProvider for Google reCAPTCHA v3
func newRecaptcha3Provider(key *config.KeySecret) *siteverifyProvider {
	return &siteverifyProvider{
		extID:       models.DomainExtensionIDGoogleDotRecaptcha3,
		id:          "recaptcha3",
		key:         key,
		defaultURL:  "https://www.google.com/recaptcha/api/siteverify",
		checkAction: true,
		scored:      true,
		client:      &http.Client{Timeout: siteverifyTimeout},
	}
}

func (p *siteverifyProvider) ExtensionID() models.DomainExtensionID {
	return p.extID
}

func (p *siteverifyProvider) ID() string {
	return p.id
}

func (p *siteverifyProvider) InstanceKey() (string, string, bool) {
	return p.key.Key, p.key.Secret, p.key.Usable()
}

func (p *siteverifyProvider) Verify(v *captchaVerification) error {
	if v.SiteKey == "" || v.Secret == "" {
		return captchaUnavailable("%s: no site key and secret configured", p.id)
	}

	// Post the solution
	form := url.Values{"secret": {v.Secret}, "response": {v.Token}}
	if v.RemoteIP != "" {
		form.Set("remoteip", v.RemoteIP)
	}
	if p.sendSiteKey {
		form.Set("sitekey", v.SiteKey)
	}
	resp, err := p.post(form)
	if err != nil {
		return captchaUnavailable("%s: %v", p.id, err)
	}

	// Check the verdict
	if !resp.Success {
		if slices.ContainsFunc(resp.ErrorCodes, func(c string) bool { return siteverifyServerErrors[c] }) {
			return captchaUnavailable("%s: verification failed with %v", p.id, resp.ErrorCodes)
		}
		return captchaFailed("rejected by %s with %v", p.id, resp.ErrorCodes)
	}

	// Check the challenge was solved on the right site, and for the right action
	if v.Hosts != nil && !slices.ContainsFunc(v.Hosts, func(h string) bool { return strings.EqualFold(h, resp.Hostname) }) {
		return captchaFailed("challenge was solved on host %q", resp.Hostname)
	}
	if p.checkAction && resp.Action != string(v.Action) {
		return captchaFailed("challenge was solved for action %q", resp.Action)
	}

	// Check the score, if any
	if p.scored {
		minScore := recaptcha3DefaultMinScore
		if s := v.Params["minScore"]; s != "" {
			if f, err := strconv.ParseFloat(s, 64); err == nil {
				minScore = f
			}
		}
		switch {
		case resp.Score == nil:
			return captchaFailed("no score returned")
		case *resp.Score < minScore:
			return captchaFailed("score %v is below %v", *resp.Score, minScore)
		}
	}
	return nil
}

// post sends the given form to the provider's siteverify endpoint and returns the parsed response
func (p *siteverifyProvider) post(form url.Values) (*siteverifyResponse, error) {
	ctx, cancel := context.WithTimeout(context.Background(), siteverifyTimeout)
	defer cancel()
	rq, err := http.NewRequestWithContext(ctx, http.MethodPost, p.url(), strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	rq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rs, err := p.client.Do(rq)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rs.Body.Close() }()
	if rs.StatusCode != http.StatusOK {
		return nil, &httpStatusError{status: rs.StatusCode}
	}
	var resp siteverifyResponse
	if err := json.NewDecoder(io.LimitReader(rs.Body, siteverifyMaxResponseSize)).Decode(&resp); err != nil {
		return nil, err
	}
	return &resp, nil
}

// setVerifyURL sets the URL to post the solutions to instead of the provider's own; an empty string restores the latter
func (p *siteverifyProvider) setVerifyURL(s string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.verifyURL = s
}

// getVerifyURL returns the URL set with setVerifyURL, empty if none
func (p *siteverifyProvider) getVerifyURL() string {
	p.mu.RLock()
	defer p.mu.RUnlock()
	return p.verifyURL
}

// url returns the URL to post the solutions to
func (p *siteverifyProvider) url() string {
	p.mu.RLock()
	defer p.mu.RUnlock()
	if p.verifyURL != "" {
		return p.verifyURL
	}
	return p.defaultURL
}

// httpStatusError is returned when a provider responds with an unexpected HTTP status
type httpStatusError struct {
	status int
}

func (e *httpStatusError) Error() string {
	return "unexpected HTTP status " + strconv.Itoa(e.status)
}
