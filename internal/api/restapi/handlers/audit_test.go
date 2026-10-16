package handlers

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"reflect"
	"testing"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func Test_auditLoginDetails(t *testing.T) {
	tests := []struct {
		name string
		u    *data.User
		host string
		want data.AuditDetails
	}{
		{"local        ", &data.User{}, "", data.AuditDetails{"method": "local"}},
		{"empty IdP    ", &data.User{FederatedIdP: sql.NullString{Valid: true}}, "", data.AuditDetails{"method": "local"}},
		{"federated    ", &data.User{FederatedIdP: sql.NullString{String: "github", Valid: true}}, "", data.AuditDetails{"method": "federated", "idp": "github"}},
		{"SSO          ", &data.User{FederatedSSO: true}, "", data.AuditDetails{"method": "sso"}},
		{"SSO wins     ", &data.User{FederatedSSO: true, FederatedIdP: sql.NullString{String: "x", Valid: true}}, "", data.AuditDetails{"method": "sso"}},
		{"on a host    ", &data.User{}, "example.com", data.AuditDetails{"method": "local", "host": "example.com"}},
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
	if got, want := auditLoginFailedDetails("wrongPassword", ""), (data.AuditDetails{"reason": "wrongPassword"}); !reflect.DeepEqual(got, want) {
		t.Errorf("auditLoginFailedDetails() = %v, want %v", got, want)
	}
	if got, want := auditLoginFailedDetails("unknownUser", "example.com"), (data.AuditDetails{"reason": "unknownUser", "host": "example.com"}); !reflect.DeepEqual(got, want) {
		t.Errorf("auditLoginFailedDetails() = %v, want %v", got, want)
	}
}

func Test_auditSignupDetails(t *testing.T) {
	tests := []struct {
		name string
		u    *data.User
		host string
		want data.AuditDetails
	}{
		{"UI, unconfirmed", &data.User{}, "", data.AuditDetails{"method": "local", "confirmed": false}},
		{"first user     ", &data.User{Confirmed: true, IsSuperuser: true}, "", data.AuditDetails{"method": "local", "confirmed": true, "superuser": true}},
		{"embed, IdP     ", &data.User{Confirmed: true, FederatedIdP: sql.NullString{String: "google", Valid: true}}, "example.com",
			data.AuditDetails{"method": "federated", "idp": "google", "confirmed": true, "host": "example.com"}},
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
	tests := []struct {
		name string
		c    *data.Comment
		want data.AuditDetails
	}{
		// A registered author is told by their ID alone, even with a custom name, which leaves nothing to scrub
		{"registered  ", &data.Comment{PageID: pageID, AuthorName: "Ann", UserCreated: uuid.NullUUID{UUID: authorID, Valid: true}},
			data.AuditDetails{"pageId": pageID, "authorId": authorID}},
		{"no author   ", &data.Comment{PageID: pageID, AuthorName: "Ann"}, data.AuditDetails{"pageId": pageID, "authorName": "Ann"}},
		{"unregistered", &data.Comment{PageID: pageID, AuthorName: "Ann", UserCreated: uuid.NullUUID{UUID: data.AnonymousUser.ID, Valid: true}},
			data.AuditDetails{"pageId": pageID, "authorName": "Ann"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := commentAuditDetails(tt.c); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("commentAuditDetails() = %v, want %v", got, tt.want)
			}
		})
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

// mockAuditI18nService is a svc.I18nService stub knowing a fixed set of messages, which it "translates" by prefixing
// them with the language
type mockAuditI18nService struct {
	svc.I18nService
	msgs map[string]string
}

func (m *mockAuditI18nService) HasMessage(id string) bool {
	_, ok := m.msgs[id]
	return ok
}

func (m *mockAuditI18nService) TranslateMap(lang, id string, params map[string]any) string {
	return fmt.Sprintf("%s:%s %v", lang, m.msgs[id], params)
}

func Test_auditEntryToDTO(t *testing.T) {
	setupServices(t, &mockServiceManager{i18n: &mockAuditI18nService{msgs: map[string]string{
		"auditUserBan": "Banned",
		"acme" + util.PluginMessageIDSeparator + "auditWidgetPaint": "Widget painted",
	}}})
	actorID, objectID, domainID, corrID := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	entry := func(pluginID, msgID string) *data.AuditEntry {
		return &data.AuditEntry{
			ID:            uuid.New(),
			PluginID:      pluginID,
			Action:        "x.y",
			Outcome:       intf.AuditOutcomeSuccess,
			ActorKind:     intf.AuditActorUser,
			ActorUserID:   uuid.NullUUID{UUID: actorID, Valid: true},
			ObjectType:    intf.AuditObjectUser,
			ObjectID:      uuid.NullUUID{UUID: objectID, Valid: true},
			DomainID:      uuid.NullUUID{UUID: domainID, Valid: true},
			Audience:      intf.AuditAudienceDomain,
			MsgID:         msgID,
			Details:       `{"n":1000000}`, // Large enough to print as 1e+06, were it a float
			IP:            sql.NullString{String: "10.0.0.0", Valid: true},
			CorrelationID: corrID,
		}
	}
	existing := map[uuid.UUID]bool{actorID: true, domainID: true}

	t.Run("readers", func(t *testing.T) {
		tests := []struct {
			name         string
			reader       intf.AuditAudience
			wantIP       string
			wantAudience string
			wantCorrID   strfmt.UUID
		}{
			{"superuser  ", intf.AuditAudienceSuperuser, "10.0.0.0", "domain", strfmt.UUID(corrID.String())},
			{"domain own.", intf.AuditAudienceDomain, "", "", ""},
			{"self       ", intf.AuditAudienceSelf, "10.0.0.0", "", ""},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				got := auditEntryToDTO(entry("", "auditUserBan"), "de", existing, tt.reader)
				if got.IP != tt.wantIP || got.Audience != tt.wantAudience || got.CorrelationID != tt.wantCorrID {
					t.Errorf("got IP=%q, audience=%q, correlationId=%q, want %q, %q, %q", got.IP, got.Audience, got.CorrelationID, tt.wantIP, tt.wantAudience, tt.wantCorrID)
				}
				if !got.ActorExists || got.ObjectExists || !got.DomainExists {
					t.Errorf("got actorExists=%v, objectExists=%v, domainExists=%v, want true, false, true", got.ActorExists, got.ObjectExists, got.DomainExists)
				}
				if want := (data.AuditDetails{"n": json.Number("1000000")}); !reflect.DeepEqual(got.Details, want) {
					t.Errorf("got details %#v, want %#v", got.Details, want)
				}
			})
		}
	})

	t.Run("messages", func(t *testing.T) {
		tests := []struct {
			name     string
			pluginID string
			msgID    string
			want     string
		}{
			{"host message      ", "", "auditUserBan", "de:Banned map[n:1000000]"},
			{"plugin message    ", "acme", "auditWidgetPaint", "de:Widget painted map[n:1000000]"},
			{"plugin, host's ID ", "acme", "auditUserBan", ""},
			{"unknown plugin    ", "gone", "auditWidgetPaint", ""},
			{"unknown message   ", "", "auditNoSuchThing", ""},
		}
		for _, tt := range tests {
			t.Run(tt.name, func(t *testing.T) {
				if got := auditEntryToDTO(entry(tt.pluginID, tt.msgID), "de", nil, intf.AuditAudienceSuperuser).Message; got != tt.want {
					t.Errorf("got message %q, want %q", got, tt.want)
				}
			})
		}
	})
}
