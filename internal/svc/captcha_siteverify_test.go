package svc

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"gitlab.com/comentario/comentario/internal/config"
)

// newTestSiteverifyServer starts a server standing in for a siteverify endpoint, which responds with the given status
// and body, and records the form it receives in the returned pointer
func newTestSiteverifyServer(t *testing.T, status int, body string) (string, *url.Values) {
	t.Helper()
	var form url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("ParseForm() = %v", err)
		}
		form = r.PostForm
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return srv.URL, &form
}

func Test_siteverifyProvider_Verify(t *testing.T) {
	type provFactory func(*config.KeySecret) *siteverifyProvider
	tests := []struct {
		name      string
		factory   provFactory
		status    int
		body      string
		hosts     []string
		params    map[string]string
		noKey     bool
		wantErr   string // "" for none, "failed" for a *CaptchaFailedError, "unavailable" for ErrCaptchaUnavailable
		wantForm  url.Values
		skipCheck bool
	}{
		{"turnstile passes           ", newTurnstileProvider, 200, `{"success":true,"hostname":"Example.com","action":"signup"}`, []string{"example.com"}, nil, false, "",
			url.Values{"secret": {"sec"}, "response": {"tok"}, "remoteip": {"1.2.3.4"}}, false},
		{"turnstile, any host        ", newTurnstileProvider, 200, `{"success":true,"hostname":"evil.com","action":"signup"}`, nil, nil, false, "", nil, true},
		{"turnstile, wrong host      ", newTurnstileProvider, 200, `{"success":true,"hostname":"evil.com","action":"signup"}`, []string{"example.com"}, nil, false, "failed", nil, true},
		{"turnstile, wrong action    ", newTurnstileProvider, 200, `{"success":true,"hostname":"example.com","action":"login"}`, []string{"example.com"}, nil, false, "failed", nil, true},
		{"turnstile, no action       ", newTurnstileProvider, 200, `{"success":true,"hostname":"example.com"}`, []string{"example.com"}, nil, false, "failed", nil, true},
		{"turnstile, rejected        ", newTurnstileProvider, 200, `{"success":false,"error-codes":["timeout-or-duplicate"]}`, nil, nil, false, "failed", nil, true},
		{"turnstile, bad secret      ", newTurnstileProvider, 200, `{"success":false,"error-codes":["invalid-input-secret"]}`, nil, nil, false, "unavailable", nil, true},
		{"turnstile, internal error  ", newTurnstileProvider, 200, `{"success":false,"error-codes":["internal-error"]}`, nil, nil, false, "unavailable", nil, true},
		{"turnstile, HTTP 500        ", newTurnstileProvider, 500, `oops`, nil, nil, false, "unavailable", nil, true},
		{"turnstile, not JSON        ", newTurnstileProvider, 200, `<html>`, nil, nil, false, "unavailable", nil, true},
		{"turnstile, no key          ", newTurnstileProvider, 200, `{"success":true}`, nil, nil, true, "unavailable", nil, true},
		{"hcaptcha passes, no action ", newHCaptchaProvider, 200, `{"success":true,"hostname":"example.com"}`, []string{"example.com"}, nil, false, "",
			url.Values{"secret": {"sec"}, "response": {"tok"}, "remoteip": {"1.2.3.4"}, "sitekey": {"site"}}, false},
		{"hcaptcha, mismatch         ", newHCaptchaProvider, 200, `{"success":false,"error-codes":["sitekey-secret-mismatch"]}`, nil, nil, false, "unavailable", nil, true},
		{"recaptcha2 passes          ", newRecaptcha2Provider, 200, `{"success":true,"hostname":"example.com"}`, []string{"example.com"}, nil, false, "",
			url.Values{"secret": {"sec"}, "response": {"tok"}, "remoteip": {"1.2.3.4"}}, false},
		{"recaptcha2, any action     ", newRecaptcha2Provider, 200, `{"success":true,"hostname":"example.com","action":"login"}`, []string{"example.com"}, nil, false, "", nil, true},
		{"recaptcha2, wrong host     ", newRecaptcha2Provider, 200, `{"success":true,"hostname":"evil.com"}`, []string{"example.com"}, nil, false, "failed", nil, true},
		{"recaptcha2, duplicate      ", newRecaptcha2Provider, 200, `{"success":false,"error-codes":["timeout-or-duplicate"]}`, nil, nil, false, "failed", nil, true},
		{"recaptcha3 passes          ", newRecaptcha3Provider, 200, `{"success":true,"hostname":"example.com","action":"signup","score":0.5}`, []string{"example.com"}, nil, false, "", nil, true},
		{"recaptcha3, low score      ", newRecaptcha3Provider, 200, `{"success":true,"hostname":"example.com","action":"signup","score":0.4}`, []string{"example.com"}, nil, false, "failed", nil, true},
		{"recaptcha3, minScore       ", newRecaptcha3Provider, 200, `{"success":true,"hostname":"example.com","action":"signup","score":0.4}`, []string{"example.com"}, map[string]string{"minScore": "0.3"}, false, "", nil, true},
		{"recaptcha3, minScore missed", newRecaptcha3Provider, 200, `{"success":true,"hostname":"example.com","action":"signup","score":0.7}`, []string{"example.com"}, map[string]string{"minScore": "0.9"}, false, "failed", nil, true},
		{"recaptcha3, no score       ", newRecaptcha3Provider, 200, `{"success":true,"hostname":"example.com","action":"signup"}`, []string{"example.com"}, nil, false, "failed", nil, true},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			u, form := newTestSiteverifyServer(t, tt.status, tt.body)
			p := tt.factory(&config.KeySecret{})
			p.setVerifyURL(u)
			v := &captchaVerification{
				Token:    "tok",
				Action:   CaptchaActionSignup,
				RemoteIP: "1.2.3.4",
				Hosts:    tt.hosts,
				SiteKey:  "site",
				Secret:   "sec",
				Params:   tt.params,
			}
			if tt.noKey {
				v.Secret = ""
			}
			err := p.Verify(v)

			var failed *CaptchaFailedError
			switch tt.wantErr {
			case "":
				if err != nil {
					t.Errorf("Verify() = %v, want no error", err)
				}
			case "failed":
				if !errors.As(err, &failed) {
					t.Errorf("Verify() = %v, want a CaptchaFailedError", err)
				}
			case "unavailable":
				if !errors.Is(err, ErrCaptchaUnavailable) {
					t.Errorf("Verify() = %v, want ErrCaptchaUnavailable", err)
				}
			}
			if !tt.skipCheck && form.Encode() != tt.wantForm.Encode() {
				t.Errorf("posted form %v, want %v", *form, tt.wantForm)
			}
		})
	}
}

func Test_siteverifyProvider_InstanceKey(t *testing.T) {
	tests := []struct {
		name string
		key  config.KeySecret
		want bool
	}{
		{"empty   ", config.KeySecret{}, false},
		{"key only", config.KeySecret{Key: "k"}, false},
		{"both    ", config.KeySecret{Key: "k", Secret: "s"}, true},
		{"disabled", config.KeySecret{Key: "k", Secret: "s", Disableable: config.Disableable{Disable: true}}, false},
	}
	for _, tt := range tests {
		t.Run(strings.TrimSpace(tt.name), func(t *testing.T) {
			k, s, usable := newTurnstileProvider(&tt.key).InstanceKey()
			if k != tt.key.Key || s != tt.key.Secret || usable != tt.want {
				t.Errorf("InstanceKey() = (%q, %q, %v), want (%q, %q, %v)", k, s, usable, tt.key.Key, tt.key.Secret, tt.want)
			}
		})
	}
}

func Test_hostnameOf(t *testing.T) {
	for in, want := range map[string]string{
		"example.com":       "example.com",
		"example.com:8080":  "example.com",
		"[::1]:80":          "::1",
		"localhost:8000":    "localhost",
		"sub.example.co.uk": "sub.example.co.uk",
	} {
		if got := hostnameOf(in); got != want {
			t.Errorf("hostnameOf(%q) = %q, want %q", in, got, want)
		}
	}
}
