package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-openapi/runtime"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/internal/util"
)

func Test_oauthFailureLevel(t *testing.T) {
	plain := errors.New("token expired")
	tests := []struct {
		name           string
		nonInteractive bool
		err            error
		want           logging.Level
	}{
		{"user failure, interactive", false, plain, logging.INFO},
		{"user failure, non-interactive", true, plain, logging.DEBUG},
		{"misconfiguration without cause", false, oauthMisconfigured(nil), logging.WARNING},
		{"misconfiguration with cause", false, oauthMisconfigured(plain), logging.WARNING},
		{"misconfiguration, non-interactive", true, oauthMisconfigured(plain), logging.WARNING},
		{"misconfiguration, wrapped further", false, fmt.Errorf("callback: %w", oauthMisconfigured(nil)), logging.WARNING},
		{"internal", false, oauthInternalError{plain}, logging.ERROR},
		{"internal, non-interactive", true, oauthInternalError{plain}, logging.ERROR},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := oauthFailureLevel(tt.nonInteractive, tt.err); got != tt.want {
				t.Errorf("oauthFailureLevel() = %v, want %v", got, tt.want)
			}
		})
	}
}

func Test_oauthMisconfigured(t *testing.T) {
	cause := errors.New("bad hex")
	err := oauthMisconfigured(cause)
	if !errors.Is(err, errOAuthMisconfigured) || !errors.Is(err, cause) {
		t.Errorf("oauthMisconfigured() = %v, want it to wrap both the marker and the cause", err)
	}
	if !errors.Is(oauthMisconfigured(nil), errOAuthMisconfigured) {
		t.Error("oauthMisconfigured(nil) doesn't match errOAuthMisconfigured")
	}
}

func Test_oauthInternalError(t *testing.T) {
	cause := errors.New("connection refused")
	err := oauthInternalError{cause}
	if err.Error() != cause.Error() {
		t.Errorf("Error() = %q, want the cause's message %q", err.Error(), cause.Error())
	}
	if !errors.Is(err, cause) {
		t.Error("oauthInternalError doesn't unwrap to its cause")
	}
}

func Test_oauthFailure_response(t *testing.T) {
	tests := []struct {
		name     string
		resp     func() any
		wantBody string
	}{
		{"user failure", func() any { return oauthFailure(false, "auth session not found", nil) }, "auth session not found"},
		{"misconfiguration", func() any { return oauthFailure(false, "domain SSO secret not set", oauthMisconfigured(nil)) }, "domain SSO secret not set"},
		{"internal", func() any { return oauthFailureInternal(false, errors.New("secret DB detail")) }, "internal error"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			tt.resp().(interface {
				WriteResponse(http.ResponseWriter, runtime.Producer)
			}).WriteResponse(rec, runtime.TextProducer())

			// The response is the same 401 page regardless of the log level, with the message but never the cause
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("status = %d, want %d", rec.Code, http.StatusUnauthorized)
			}
			body := rec.Body.String()
			if !strings.Contains(body, tt.wantBody) {
				t.Errorf("body doesn't contain %q: %s", tt.wantBody, body)
			}
			if strings.Contains(body, "secret DB detail") || strings.Contains(body, "misconfiguration") {
				t.Errorf("body leaks the logged error: %s", body)
			}

			// The auth session cookie is wiped
			if c := rec.Header().Get("Set-Cookie"); !strings.Contains(c, util.CookieNameAuthSession+"=") {
				t.Errorf("Set-Cookie = %q, want the auth session cookie wiped", c)
			}
		})
	}
}
