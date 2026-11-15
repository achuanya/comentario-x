package svc

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// sessionCookieValue returns a session cookie value combining the given user and session IDs
func sessionCookieValue(userID, sessionID uuid.UUID) string {
	return base64.RawURLEncoding.EncodeToString(append(userID[:], sessionID[:]...))
}

func Test_authService_AuthenticateUserByCookieHeader_failures(t *testing.T) {
	svc := &authService{}
	cookie := util.CookieNameUserSession + "="
	tests := []struct {
		name    string
		header  string
		wantErr error // The error the failure must be classified by
	}{
		{"other cookies only", util.CookieNameLanguage + "=en", nil},
		{"undecodable cookie", cookie + "!garbage!", ErrSessionCookieInvalid},
		{"wrong length cookie", cookie + base64.RawURLEncoding.EncodeToString([]byte("short")), ErrSessionCookieInvalid},
		{"anonymous user's session", cookie + sessionCookieValue(data.AnonymousUser.ID, uuid.New()), ErrNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// The outward error is always the same
			if _, err := svc.AuthenticateUserByCookieHeader(tt.header); !errors.Is(err, ErrUnauthorised) {
				t.Errorf("AuthenticateUserByCookieHeader() error = %v, want ErrUnauthorised", err)
			}

			// The underlying error must be classifiable
			_, err := svc.GetUserBySessionCookie(&http.Request{Header: http.Header{"Cookie": []string{tt.header}}})
			if tt.wantErr != nil && !errors.Is(err, tt.wantErr) {
				t.Errorf("GetUserBySessionCookie() error = %v, want %v", err, tt.wantErr)
			}
			if _, ok := cookieAuthFailureLevel(err); ok != (tt.wantErr != nil) {
				t.Errorf("cookieAuthFailureLevel(%v) logs = %v, want %v", err, ok, tt.wantErr != nil)
			}
		})
	}
}

func Test_cookieAuthFailureLevel(t *testing.T) {
	denied := exmodels.ErrorUserBanned.Error()
	tests := []struct {
		name    string
		err     error
		wantLvl logging.Level
		wantOK  bool
	}{
		{"no cookie", http.ErrNoCookie, 0, false},
		{"malformed cookie", fmt.Errorf("%w: bad base64", ErrSessionCookieInvalid), logging.DEBUG, true},
		{"expired session", ErrNotFound, logging.DEBUG, true},
		{"user denied", fmt.Errorf("%w: %w", ErrUserCannotAuthenticate, denied), logging.INFO, true},
		{"server-side failure", errors.New("connection refused"), logging.WARNING, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			lvl, ok := cookieAuthFailureLevel(tt.err)
			if ok != tt.wantOK || (ok && lvl != tt.wantLvl) {
				t.Errorf("cookieAuthFailureLevel() = (%v, %v), want (%v, %v)", lvl, ok, tt.wantLvl, tt.wantOK)
			}
		})
	}
}
