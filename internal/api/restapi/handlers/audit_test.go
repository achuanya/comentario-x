package handlers

import (
	"database/sql"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/data"
)

func Test_auditLoginDetails(t *testing.T) {
	tests := []struct {
		name string
		u    *data.User
		host string
		want map[string]any
	}{
		{"local        ", &data.User{}, "", map[string]any{"method": "local"}},
		{"empty IdP    ", &data.User{FederatedIdP: sql.NullString{Valid: true}}, "", map[string]any{"method": "local"}},
		{"federated    ", &data.User{FederatedIdP: sql.NullString{String: "github", Valid: true}}, "", map[string]any{"method": "federated", "idp": "github"}},
		{"SSO          ", &data.User{FederatedSSO: true}, "", map[string]any{"method": "sso"}},
		{"SSO wins     ", &data.User{FederatedSSO: true, FederatedIdP: sql.NullString{String: "x", Valid: true}}, "", map[string]any{"method": "sso"}},
		{"on a host    ", &data.User{}, "example.com", map[string]any{"method": "local", "host": "example.com"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := auditLoginDetails(tt.u, tt.host); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("auditLoginDetails() = %v, want %v", got, tt.want)
			}
		})
	}
}

func Test_auditLoginFailedDetails(t *testing.T) {
	if got, want := auditLoginFailedDetails("wrongPassword", ""), map[string]any{"reason": "wrongPassword"}; !reflect.DeepEqual(got, want) {
		t.Errorf("auditLoginFailedDetails() = %v, want %v", got, want)
	}
	if got, want := auditLoginFailedDetails("unknownUser", "example.com"), map[string]any{"reason": "unknownUser", "host": "example.com"}; !reflect.DeepEqual(got, want) {
		t.Errorf("auditLoginFailedDetails() = %v, want %v", got, want)
	}
}

func Test_auditSignupDetails(t *testing.T) {
	tests := []struct {
		name string
		u    *data.User
		host string
		want map[string]any
	}{
		{"UI, unconfirmed", &data.User{}, "", map[string]any{"method": "local", "confirmed": false}},
		{"first user     ", &data.User{Confirmed: true, IsSuperuser: true}, "", map[string]any{"method": "local", "confirmed": true, "superuser": true}},
		{"embed, IdP     ", &data.User{Confirmed: true, FederatedIdP: sql.NullString{String: "google", Valid: true}}, "example.com",
			map[string]any{"method": "federated", "idp": "google", "confirmed": true, "host": "example.com"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := auditSignupDetails(tt.u, tt.host); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("auditSignupDetails() = %v, want %v", got, tt.want)
			}
		})
	}
}

func Test_commentAuditDetails(t *testing.T) {
	pageID, authorID := uuid.New(), uuid.New()
	got := commentAuditDetails(&data.Comment{PageID: pageID, AuthorName: "Ann", UserCreated: uuid.NullUUID{UUID: authorID, Valid: true}})
	if want := map[string]any{"pageId": pageID, "authorName": "Ann", "authorId": authorID}; !reflect.DeepEqual(got, want) {
		t.Errorf("commentAuditDetails() = %v, want %v", got, want)
	}
	if _, ok := commentAuditDetails(&data.Comment{PageID: pageID})["authorId"]; ok {
		t.Error("commentAuditDetails() has an authorId for a comment without an author")
	}
	anon := &data.Comment{PageID: pageID, UserCreated: uuid.NullUUID{UUID: data.AnonymousUser.ID, Valid: true}}
	if _, ok := commentAuditDetails(anon)["authorId"]; ok {
		t.Error("commentAuditDetails() has an authorId for an anonymous comment")
	}
}

func Test_auditURLHost(t *testing.T) {
	for in, want := range map[string]string{
		"":                              "",
		"https://audit.example.com/":    "audit.example.com",
		"http://example.com:8080/x?y=1": "example.com:8080",
		"not a url with a %zz":          "",
	} {
		if got := auditURLHost(in); got != want {
			t.Errorf("auditURLHost(%q) = %q, want %q", in, got, want)
		}
	}
}
