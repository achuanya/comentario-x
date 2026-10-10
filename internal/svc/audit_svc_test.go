package svc

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
)

// withAuditConfig runs the test with the given audit-related server config, restoring the original afterwards
func withAuditConfig(t *testing.T, noAudit, fullIPs bool) {
	t.Helper()
	prevNoAudit, prevFullIPs := config.ServerConfig.NoAudit, config.ServerConfig.Logging.FullIPs
	config.ServerConfig.NoAudit, config.ServerConfig.Logging.FullIPs = noAudit, fullIPs
	t.Cleanup(func() {
		config.ServerConfig.NoAudit, config.ServerConfig.Logging.FullIPs = prevNoAudit, prevFullIPs
	})
}

func Test_newAuditEntry_validation(t *testing.T) {
	ac := NewSystemAuditContext()
	domainID := uuid.New()
	ok := func() *AuditEvent { return &AuditEvent{Action: "user.ban", ObjectType: data.AuditObjectUser} }
	with := func(f func(e *AuditEvent)) *AuditEvent { e := ok(); f(e); return e }

	tests := []struct {
		name     string
		pluginID string
		ac       *AuditContext
		e        *AuditEvent
		outcome  data.AuditOutcome
		wantErr  bool
	}{
		{"valid                       ", "", ac, ok(), data.AuditOutcomeSuccess, false},
		{"valid, denied               ", "", ac, ok(), data.AuditOutcomeDenied, false},
		{"valid, failed               ", "", ac, ok(), data.AuditOutcomeFailed, false},
		{"valid, plugin               ", "acme", ac, ok(), data.AuditOutcomeSuccess, false},
		{"valid, camel-case segments  ", "", ac, with(func(e *AuditEvent) { e.Action = "domain.ssoSecret.new2" }), data.AuditOutcomeSuccess, false},
		{"valid, domain audience      ", "", ac, with(func(e *AuditEvent) { e.WithAudience(data.AuditAudienceDomain).DomainID = &domainID }), data.AuditOutcomeSuccess, false},
		{"no context                  ", "", nil, ok(), data.AuditOutcomeSuccess, true},
		{"no event                    ", "", ac, nil, data.AuditOutcomeSuccess, true},
		{"empty action                ", "", ac, with(func(e *AuditEvent) { e.Action = "" }), data.AuditOutcomeSuccess, true},
		{"uppercase action            ", "", ac, with(func(e *AuditEvent) { e.Action = "User.ban" }), data.AuditOutcomeSuccess, true},
		{"action with an empty segment", "", ac, with(func(e *AuditEvent) { e.Action = "user..ban" }), data.AuditOutcomeSuccess, true},
		{"action with a trailing dot  ", "", ac, with(func(e *AuditEvent) { e.Action = "user." }), data.AuditOutcomeSuccess, true},
		{"action with a dash          ", "", ac, with(func(e *AuditEvent) { e.Action = "user-ban" }), data.AuditOutcomeSuccess, true},
		{"action too long             ", "", ac, with(func(e *AuditEvent) { e.Action = strings.Repeat("a", data.MaxAuditActionLength+1) }), data.AuditOutcomeSuccess, true},
		{"empty object type           ", "", ac, with(func(e *AuditEvent) { e.ObjectType = "" }), data.AuditOutcomeSuccess, true},
		{"object type too long        ", "", ac, with(func(e *AuditEvent) { e.ObjectType = strings.Repeat("a", data.MaxAuditObjectTypeLength+1) }), data.AuditOutcomeSuccess, true},
		{"plugin ID too long          ", strings.Repeat("a", data.MaxAuditPluginIDLength+1), ac, ok(), data.AuditOutcomeSuccess, true},
		{"unknown outcome             ", "", ac, ok(), "maybe", true},
		{"unknown audience            ", "", ac, with(func(e *AuditEvent) { e.WithAudience("everyone") }), data.AuditOutcomeSuccess, true},
		{"domain audience, no domain  ", "", ac, with(func(e *AuditEvent) { e.WithAudience(data.AuditAudienceDomain) }), data.AuditOutcomeSuccess, true},
		{"details too long            ", "", ac, with(func(e *AuditEvent) { e.Details = map[string]any{"x": strings.Repeat("a", data.MaxAuditDetailsLength)} }), data.AuditOutcomeSuccess, true},
		{"details not serialisable    ", "", ac, with(func(e *AuditEvent) { e.Details = map[string]any{"x": func() {}} }), data.AuditOutcomeSuccess, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := newAuditEntry(tt.pluginID, tt.ac, tt.e, tt.outcome, time.Now())
			if gotErr := err != nil; gotErr != tt.wantErr {
				t.Errorf("newAuditEntry() error = %v, want error = %v", err, tt.wantErr)
			} else if gotErr && !errors.Is(err, ErrInvalidAuditEvent) {
				t.Errorf("newAuditEntry() error = %v, want it to wrap ErrInvalidAuditEvent", err)
			}
		})
	}
}

func Test_newAuditEntry_fields(t *testing.T) {
	withAuditConfig(t, false, false)
	now := time.Date(2026, 10, 10, 12, 0, 0, 0, time.UTC)
	actor := &data.User{ID: uuid.New(), Email: "admin@example.com", Name: "Ada Admin"}
	target := &data.User{ID: uuid.New(), Email: "user@example.com", Name: "Ursula"}
	ac := &AuditContext{Actor: actor, IP: "192.168.12.34", CorrelationID: uuid.New()}

	e, err := newAuditEntry("", ac, AuditUserEvent("user.ban", target, map[string]any{"countDeletedComments": 3}), data.AuditOutcomeSuccess, now)
	if err != nil {
		t.Fatalf("newAuditEntry() error = %v", err)
	}

	// The ID is time-ordered
	if v := e.ID.Version(); v != 7 {
		t.Errorf("ID version = %d, want 7", v)
	}
	checks := []struct {
		name      string
		got, want any
	}{
		{"CreatedTime  ", e.CreatedTime, now},
		{"PluginID     ", e.PluginID, ""},
		{"Action       ", e.Action, "user.ban"},
		{"Outcome      ", e.Outcome, data.AuditOutcomeSuccess},
		{"ActorKind    ", e.ActorKind, data.AuditActorUser},
		{"ActorUserID  ", e.ActorUserID, uuid.NullUUID{UUID: actor.ID, Valid: true}},
		{"ActorName    ", e.ActorName, "Ada Admin <admin@example.com>"},
		{"ObjectType   ", e.ObjectType, data.AuditObjectUser},
		{"ObjectID     ", e.ObjectID, uuid.NullUUID{UUID: target.ID, Valid: true}},
		{"ObjectName   ", e.ObjectName, "Ursula <user@example.com>"},
		{"DomainID     ", e.DomainID.Valid, false},
		{"Audience     ", e.Audience, data.AuditAudienceSuperuser},
		{"MsgID        ", e.MsgID, "auditUserBan"},
		{"Details      ", e.Details, `{"countDeletedComments":3}`},
		{"IP (masked)  ", e.IP.String, "192.168.x.x"},
		{"CorrelationID", e.CorrelationID, ac.CorrelationID},
	}
	for _, c := range checks {
		if c.got != c.want {
			t.Errorf("%s = %v, want %v", c.name, c.got, c.want)
		}
	}
}

func Test_newAuditEntry_actorAndIP(t *testing.T) {
	user := &data.User{ID: uuid.New(), Email: "a@example.com"}
	tests := []struct {
		name     string
		actor    *data.User
		ip       string
		fullIPs  bool
		wantKind data.AuditActorKind
		wantID   bool
		wantName string
		wantIP   any // nil means no IP
	}{
		{"system        ", nil, "", false, data.AuditActorSystem, false, "", nil},
		{"anonymous     ", data.AnonymousUser, "10.1.2.3", false, data.AuditActorAnonymous, false, "", "10.1.x.x"},
		{"user, email   ", user, "10.1.2.3", true, data.AuditActorUser, true, "a@example.com", "10.1.2.3"},
		{"user, IPv6    ", user, "2001:db8::1", false, data.AuditActorUser, true, "a@example.com", "2001:db8:x:x:x:x:x:x"},
		{"user, no IP   ", user, "", false, data.AuditActorUser, true, "a@example.com", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withAuditConfig(t, false, tt.fullIPs)
			ac := &AuditContext{Actor: tt.actor, IP: tt.ip, CorrelationID: uuid.New()}
			e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y"}, data.AuditOutcomeSuccess, time.Now())
			if err != nil {
				t.Fatalf("newAuditEntry() error = %v", err)
			}
			if e.ActorKind != tt.wantKind {
				t.Errorf("ActorKind = %q, want %q", e.ActorKind, tt.wantKind)
			}
			if e.ActorUserID.Valid != tt.wantID {
				t.Errorf("ActorUserID.Valid = %v, want %v", e.ActorUserID.Valid, tt.wantID)
			}
			if e.ActorName != tt.wantName {
				t.Errorf("ActorName = %q, want %q", e.ActorName, tt.wantName)
			}
			if tt.wantIP == nil {
				if e.IP.Valid {
					t.Errorf("IP = %q, want none", e.IP.String)
				}
			} else if !e.IP.Valid || e.IP.String != tt.wantIP {
				t.Errorf("IP = %v, want %q", e.IP, tt.wantIP)
			}
		})
	}
}

func Test_newAuditEntry_snapshotsAreTruncated(t *testing.T) {
	long := strings.Repeat("é", data.MaxAuditNameLength) // Twice the byte length allowed
	ac := &AuditContext{Actor: &data.User{ID: uuid.New(), Name: long}, CorrelationID: uuid.New()}
	e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y", ObjectName: long}, data.AuditOutcomeSuccess, time.Now())
	if err != nil {
		t.Fatalf("newAuditEntry() error = %v", err)
	}
	for name, s := range map[string]string{"ActorName": e.ActorName, "ObjectName": e.ObjectName} {
		if len(s) > data.MaxAuditNameLength {
			t.Errorf("len(%s) = %d, want at most %d", name, len(s), data.MaxAuditNameLength)
		}
	}
}

func Test_newAuditEntry_detailsAreAnObject(t *testing.T) {
	ac := NewSystemAuditContext()
	for _, details := range []map[string]any{nil, {}} {
		e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y", Details: details}, data.AuditOutcomeSuccess, time.Now())
		if err != nil {
			t.Fatalf("newAuditEntry() error = %v", err)
		}
		if e.Details != "{}" {
			t.Errorf("Details = %q for %#v, want \"{}\"", e.Details, details)
		}
	}
}

func Test_auditMsgID(t *testing.T) {
	tests := map[string]string{
		"user.ban":             "auditUserBan",
		"domain.ssoSecret.new": "auditDomainSsoSecretNew",
		"user.sessions.expire": "auditUserSessionsExpire",
		"x":                    "auditX",
	}
	for action, want := range tests {
		if got := auditMsgID(action); got != want {
			t.Errorf("auditMsgID(%q) = %q, want %q", action, got, want)
		}
	}
}

func TestAuditChanges(t *testing.T) {
	cc := AuditChanges{}.
		Add("same", "a", "a").
		Add("name", "Old", "New").
		Add("flag", false, true).
		AddSecret("password", true).
		AddSecret("unchangedSecret", false)
	b, err := json.Marshal(cc.Details())
	if err != nil {
		t.Fatalf("json.Marshal() error = %v", err)
	}
	want := `{"changes":[{"key":"name","old":"Old","new":"New"},{"key":"flag","old":false,"new":true},{"key":"password"}]}`
	if string(b) != want {
		t.Errorf("Details() = %s, want %s", b, want)
	}

	// No changes, no details
	if d := (AuditChanges{}).Add("same", 1, 1).Details(); d != nil {
		t.Errorf("Details() = %v, want nil", d)
	}
}

func TestStmtInsertAuditEntry(t *testing.T) {
	e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, data.AuditOutcomeSuccess, time.Now())
	if err != nil {
		t.Fatalf("newAuditEntry() error = %v", err)
	}
	for dialect, want := range map[string][]string{
		"postgres":  {`INSERT INTO "cm_audit_log"`, `"correlation_id"`, `"details"`},
		"sqlite3ex": {"INSERT INTO `cm_audit_log`", "`correlation_id`", "`details`"},
	} {
		q, _, err := stmtInsertAuditEntry(goqu.Dialect(dialect), e).Prepared(true).ToSQL()
		if err != nil {
			t.Fatalf("%s: ToSQL() error = %v", dialect, err)
		}
		for _, w := range want {
			if !strings.Contains(q, w) {
				t.Errorf("%s: statement %q doesn't contain %q", dialect, q, w)
			}
		}
	}
}

func TestAuditService_disabled(t *testing.T) {
	// With the audit log disabled nothing is recorded, and the database isn't touched: the service has none here, so
	// reaching for it would panic
	withAuditConfig(t, true, false)
	s := &auditService{}
	if err := s.Record(NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}); err != nil {
		t.Errorf("Record() error = %v", err)
	}
	if err := s.RecordDetached(NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, data.AuditOutcomeDenied); err != nil {
		t.Errorf("RecordDetached() error = %v", err)
	}
}

func TestAuditCommentEvent(t *testing.T) {
	d := &data.Domain{ID: uuid.New(), Host: "example.com"}
	p := &data.DomainPage{Path: "/blog/post"}
	c := &data.Comment{ID: uuid.New()}
	e := AuditCommentEvent("comment.approve", d, p, c, nil)
	if e.ObjectType != data.AuditObjectComment || *e.ObjectID != c.ID || *e.DomainID != d.ID {
		t.Errorf("AuditCommentEvent() = %+v, want it to name the comment and its domain", e)
	}
	if e.ObjectName != "example.com/blog/post" {
		t.Errorf("ObjectName = %q, want %q", e.ObjectName, "example.com/blog/post")
	}
	if e.Audience != data.AuditAudienceDomain {
		t.Errorf("Audience = %q, want %q", e.Audience, data.AuditAudienceDomain)
	}
}

func TestAuditWebhookEvent(t *testing.T) {
	d := &data.Domain{ID: uuid.New()}
	for _, tt := range []struct {
		name, whName, url, want string
	}{
		{"named  ", "Slack", "https://hooks.example.com/1", "Slack"},
		{"unnamed", "", "https://hooks.example.com/1", "https://hooks.example.com/1"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			w := &data.DomainWebhook{ID: uuid.New(), Name: tt.whName, URL: tt.url}
			e := AuditWebhookEvent("webhook.create", d, w, nil)
			if e.ObjectName != tt.want {
				t.Errorf("ObjectName = %q, want %q", e.ObjectName, tt.want)
			}
			if e.ObjectType != data.AuditObjectWebhook || *e.ObjectID != w.ID || *e.DomainID != d.ID || e.Audience != data.AuditAudienceDomain {
				t.Errorf("AuditWebhookEvent() = %+v, want it to name the webhook and its domain, for the domain's owners", e)
			}
		})
	}
}
