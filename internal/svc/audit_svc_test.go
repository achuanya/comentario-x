package svc

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/doug-martin/goqu/v9/exp"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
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
	ok := func() *AuditEvent { return &AuditEvent{Action: "user.ban", ObjectType: intf.AuditObjectUser} }
	with := func(f func(e *AuditEvent)) *AuditEvent { e := ok(); f(e); return e }

	tests := []struct {
		name     string
		pluginID string
		ac       *AuditContext
		e        *AuditEvent
		outcome  intf.AuditOutcome
		wantErr  bool
	}{
		{"valid                       ", "", ac, ok(), intf.AuditOutcomeSuccess, false},
		{"valid, denied               ", "", ac, ok(), intf.AuditOutcomeDenied, false},
		{"valid, failed               ", "", ac, ok(), intf.AuditOutcomeFailed, false},
		{"valid, plugin               ", "acme", ac, ok(), intf.AuditOutcomeSuccess, false},
		{"valid, camel-case segments  ", "", ac, with(func(e *AuditEvent) { e.Action = "domain.ssoSecret.new2" }), intf.AuditOutcomeSuccess, false},
		{"valid, domain audience      ", "", ac, with(func(e *AuditEvent) { e.WithAudience(intf.AuditAudienceDomain).DomainID = &domainID }), intf.AuditOutcomeSuccess, false},
		{"no context                  ", "", nil, ok(), intf.AuditOutcomeSuccess, true},
		{"no event                    ", "", ac, nil, intf.AuditOutcomeSuccess, true},
		{"empty action                ", "", ac, with(func(e *AuditEvent) { e.Action = "" }), intf.AuditOutcomeSuccess, true},
		{"uppercase action            ", "", ac, with(func(e *AuditEvent) { e.Action = "User.ban" }), intf.AuditOutcomeSuccess, true},
		{"action with an empty segment", "", ac, with(func(e *AuditEvent) { e.Action = "user..ban" }), intf.AuditOutcomeSuccess, true},
		{"action with a trailing dot  ", "", ac, with(func(e *AuditEvent) { e.Action = "user." }), intf.AuditOutcomeSuccess, true},
		{"action with a dash          ", "", ac, with(func(e *AuditEvent) { e.Action = "user-ban" }), intf.AuditOutcomeSuccess, true},
		{"action too long             ", "", ac, with(func(e *AuditEvent) { e.Action = strings.Repeat("a", data.MaxAuditActionLength+1) }), intf.AuditOutcomeSuccess, true},
		{"empty object type           ", "", ac, with(func(e *AuditEvent) { e.ObjectType = "" }), intf.AuditOutcomeSuccess, true},
		{"object type too long        ", "", ac, with(func(e *AuditEvent) { e.ObjectType = strings.Repeat("a", data.MaxAuditObjectTypeLength+1) }), intf.AuditOutcomeSuccess, true},
		{"plugin ID too long          ", strings.Repeat("a", data.MaxAuditPluginIDLength+1), ac, ok(), intf.AuditOutcomeSuccess, true},
		{"unknown outcome             ", "", ac, ok(), "maybe", true},
		{"unknown audience            ", "", ac, with(func(e *AuditEvent) { e.WithAudience("everyone") }), intf.AuditOutcomeSuccess, true},
		{"domain audience, no domain  ", "", ac, with(func(e *AuditEvent) { e.WithAudience(intf.AuditAudienceDomain) }), intf.AuditOutcomeSuccess, true},
		{"details too long, host      ", "", ac, with(func(e *AuditEvent) {
			e.Details = data.AuditDetails{"x": strings.Repeat("a", data.MaxAuditDetailsLength)}
		}), intf.AuditOutcomeSuccess, false},
		{"details too long, plugin    ", "acme", ac, with(func(e *AuditEvent) {
			e.Details = data.AuditDetails{"x": strings.Repeat("a", data.MaxAuditDetailsLength)}
		}), intf.AuditOutcomeSuccess, true},
		{"details not serialisable    ", "", ac, with(func(e *AuditEvent) { e.Details = data.AuditDetails{"x": func() {}} }), intf.AuditOutcomeSuccess, true},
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

	e, err := newAuditEntry("", ac, AuditUserEvent("user.ban", target, data.AuditDetails{"countDeletedComments": 3}), intf.AuditOutcomeSuccess, now)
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
		{"Outcome      ", e.Outcome, intf.AuditOutcomeSuccess},
		{"ActorKind    ", e.ActorKind, intf.AuditActorUser},
		{"ActorUserID  ", e.ActorUserID, uuid.NullUUID{UUID: actor.ID, Valid: true}},
		{"ActorName    ", e.ActorName, "Ada Admin <admin@example.com>"},
		{"ObjectType   ", e.ObjectType, intf.AuditObjectUser},
		{"ObjectID     ", e.ObjectID, uuid.NullUUID{UUID: target.ID, Valid: true}},
		{"ObjectName   ", e.ObjectName, "Ursula <user@example.com>"},
		{"DomainID     ", e.DomainID.Valid, false},
		{"Audience     ", e.Audience, intf.AuditAudienceSuperuser},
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
		wantKind intf.AuditActorKind
		wantID   bool
		wantName string
		wantIP   any // nil means no IP
	}{
		{"system     ", nil, "", false, intf.AuditActorSystem, false, "", nil},
		{"anonymous  ", data.AnonymousUser, "10.1.2.3", false, intf.AuditActorAnonymous, false, "", "10.1.x.x"},
		{"user, email", user, "10.1.2.3", true, intf.AuditActorUser, true, "a@example.com", "10.1.2.3"},
		{"user, IPv6 ", user, "2001:db8::1", false, intf.AuditActorUser, true, "a@example.com", "2001:db8:x:x:x:x:x:x"},
		{"user, no IP", user, "", false, intf.AuditActorUser, true, "a@example.com", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withAuditConfig(t, false, tt.fullIPs)
			ac := &AuditContext{Actor: tt.actor, IP: tt.ip, CorrelationID: uuid.New()}
			e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y"}, intf.AuditOutcomeSuccess, time.Now())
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

func TestNewAuditContext_correlationID(t *testing.T) {
	// Contexts made for the same request share its correlation ID, whoever the actor
	r, want := util.RequestWithCorrelationID(httptest.NewRequest(http.MethodPost, "http://foo/bar", nil))
	if got := NewAuditContext(nil, r).CorrelationID; got != want {
		t.Errorf("CorrelationID = %s, want the request's %s", got, want)
	}
	if got := NewAuditContext(&data.User{ID: uuid.New()}, r).CorrelationID; got != want {
		t.Errorf("CorrelationID = %s, want the request's %s", got, want)
	}

	// A request without an ID, and no request at all, get a new one each time
	bare := httptest.NewRequest(http.MethodPost, "http://foo/bar", nil)
	for _, r := range []*http.Request{bare, nil} {
		a, b := NewAuditContext(nil, r).CorrelationID, NewAuditContext(nil, r).CorrelationID
		if a == uuid.Nil || a == b {
			t.Errorf("CorrelationIDs = %s, %s, want two different new ones", a, b)
		}
	}
}

func Test_newAuditEntry_snapshotsAreTruncated(t *testing.T) {
	long := strings.Repeat("é", data.MaxAuditNameLength) // Twice the byte length allowed
	ac := &AuditContext{Actor: &data.User{ID: uuid.New(), Name: long}, CorrelationID: uuid.New()}
	e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y", ObjectName: long}, intf.AuditOutcomeSuccess, time.Now())
	if err != nil {
		t.Fatalf("newAuditEntry() error = %v", err)
	}
	for name, s := range map[string]string{"ActorName": e.ActorName, "ObjectName": e.ObjectName} {
		if len(s) > data.MaxAuditNameLength {
			t.Errorf("len(%s) = %d, want at most %d", name, len(s), data.MaxAuditNameLength)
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

func TestStmtInsertAuditEntry(t *testing.T) {
	e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, intf.AuditOutcomeSuccess, time.Now())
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
	if err := s.RecordDetached(NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, intf.AuditOutcomeDenied); err != nil {
		t.Errorf("RecordDetached() error = %v", err)
	}
}

func TestAuditService_Record_failure(t *testing.T) {
	// A failure to record fails the action only if it rolls the action back, that is, in a transaction. An invalid
	// event fails before the database is reached, which makes for a failure no database is needed for
	withAuditConfig(t, false, false)
	bad := &AuditEvent{Action: "Not Valid", ObjectType: "y"}
	tests := []struct {
		name    string
		tx      *persistence.DatabaseTx
		wantErr bool
	}{
		{"in a transaction  ", &persistence.DatabaseTx{}, true},
		{"no transaction    ", nil, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			s := &auditService{dbTxAware: dbTxAware{tx: tt.tx, db: &persistence.Database{}}}
			if err := s.Record(NewSystemAuditContext(), bad); (err != nil) != tt.wantErr {
				t.Errorf("Record() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestAuditCommentEvent(t *testing.T) {
	d := &data.Domain{ID: uuid.New(), Host: "example.com"}
	p := &data.DomainPage{Path: "/blog/post"}
	c := &data.Comment{ID: uuid.New()}
	e := AuditCommentEvent("comment.approve", d, p, c, nil)
	if e.ObjectType != intf.AuditObjectComment || *e.ObjectID != c.ID || *e.DomainID != d.ID {
		t.Errorf("AuditCommentEvent() = %+v, want it to name the comment and its domain", e)
	}
	if e.ObjectName != "example.com/blog/post" {
		t.Errorf("ObjectName = %q, want %q", e.ObjectName, "example.com/blog/post")
	}
	if e.Audience != intf.AuditAudienceDomain {
		t.Errorf("Audience = %q, want %q", e.Audience, intf.AuditAudienceDomain)
	}
}

func TestAuditWebhookEvent(t *testing.T) {
	d := &data.Domain{ID: uuid.New()}
	for _, tt := range []struct {
		name, whName, url, want string
	}{
		{"named  ", "Slack", "https://hooks.example.com/1", "Slack"},
		{"unnamed", "", "https://hooks.example.com/1?token=x", "https://hooks.example.com/…"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			w := &data.DomainWebhook{ID: uuid.New(), Name: tt.whName, URL: tt.url}
			e := AuditWebhookEvent("webhook.create", d, w, nil)
			if e.ObjectName != tt.want {
				t.Errorf("ObjectName = %q, want %q", e.ObjectName, tt.want)
			}
			if e.ObjectType != intf.AuditObjectWebhook || *e.ObjectID != w.ID || *e.DomainID != d.ID || e.Audience != intf.AuditAudienceDomain {
				t.Errorf("AuditWebhookEvent() = %+v, want it to name the webhook and its domain, for the domain's owners", e)
			}
		})
	}
}

func TestAuditMailEvent(t *testing.T) {
	userID, domainID := uuid.New(), uuid.New()
	for _, tt := range []struct {
		name     string
		domainID *uuid.UUID
	}{
		{"about a user  ", nil},
		{"about a domain", &domainID},
	} {
		t.Run(tt.name, func(t *testing.T) {
			e := AuditMailEvent("acme:mailHello", &userID, tt.domainID, "John Smithe", "johndoe@example.com")
			if e.Action != "mail.send" || e.ObjectType != intf.AuditObjectUser || *e.ObjectID != userID || e.DomainID != tt.domainID {
				t.Errorf("AuditMailEvent() = %+v, want a mail.send about the recipient, filed under the given domain", e)
			}
			// Superusers only, even with a domain the owners could otherwise read the entry for
			if e.Audience != "" && e.Audience != intf.AuditAudienceSuperuser {
				t.Errorf("Audience = %q, want superusers only", e.Audience)
			}
			// The recipient is named in the label, which a scrub clears, and nowhere in the details, which it doesn't
			if want := "John Smithe <johndoe@example.com>"; e.ObjectName != want {
				t.Errorf("ObjectName = %q, want %q", e.ObjectName, want)
			}
			want := data.AuditDetails{"mail": "acme:mailHello"}
			if !reflect.DeepEqual(e.Details, want) {
				t.Errorf("Details = %#v, want %#v", e.Details, want)
			}
		})
	}
}

// newAuditTestDB returns an in-memory SQLite database with the audit log table in it
func newAuditTestDB(t *testing.T) *goqu.Database {
	t.Helper()
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatalf("sql.Open() error = %v", err)
	}
	db.SetMaxOpenConns(1) // Every connection would get a database of its own
	t.Cleanup(func() { _ = db.Close() })
	ddl, err := os.ReadFile("../../resources/db/sqlite3/0011-audit-log.sql")
	if err != nil {
		t.Fatalf("os.ReadFile() error = %v", err)
	}
	if _, err := db.Exec(string(ddl)); err != nil {
		t.Fatalf("db.Exec() error = %v", err)
	}
	return goqu.New("sqlite3ex", db)
}

// sqliteJSONText is what persistence.Database.JSONText() returns for SQLite
func sqliteJSONText(col, key string) exp.LiteralExpression {
	return goqu.L(fmt.Sprintf("json_extract(%s, '$.%s')", col, key))
}

func TestStmtListAuditEntries_filters(t *testing.T) {
	db := newAuditTestDB(t)
	alice := &data.User{ID: uuid.New(), Email: "alice@example.com", Name: "Alice"}
	bob := &data.User{ID: uuid.New(), Email: "bob@example.com", Name: "Bob"}
	domainID := uuid.New()
	t0 := time.Date(2026, 10, 10, 12, 0, 0, 0, time.UTC)

	// Record some entries, a minute apart
	type rec struct {
		name     string
		pluginID string
		actor    *data.User
		e        *AuditEvent
		outcome  intf.AuditOutcome
	}
	recs := []rec{
		{"aliceLogin        ", "", alice, AuditUserEvent("auth.login", alice, data.AuditDetails{"method": "local"}).WithAudience(intf.AuditAudienceSelf), intf.AuditOutcomeSuccess},
		{"bobLoginFailed    ", "", nil, AuditUserEvent("auth.loginFailed", bob, nil).WithAudience(intf.AuditAudienceSelf), intf.AuditOutcomeFailed},
		{"aliceBansBob      ", "", alice, AuditUserEvent("user.ban", bob, nil), intf.AuditOutcomeSuccess},
		{"aliceUpdatesDomain", "", alice, &AuditEvent{Action: "domain.update", ObjectType: intf.AuditObjectDomain, ObjectID: &domainID, DomainID: &domainID, Audience: intf.AuditAudienceDomain}, intf.AuditOutcomeSuccess},
		{"bobSsoLogin       ", "", bob, AuditUserEvent("auth.login", bob, data.AuditDetails{"method": "sso"}).WithAudience(intf.AuditAudienceSelf), intf.AuditOutcomeSuccess},
		{"acmeWidget        ", "acme", alice, &AuditEvent{Action: "widget.paint", ObjectType: "widget", DomainID: &domainID}, intf.AuditOutcomeSuccess},
		{"otherWidget       ", "other", nil, &AuditEvent{Action: "widget.paint", ObjectType: "widget"}, intf.AuditOutcomeSuccess},
	}
	ids := map[uuid.UUID]string{}
	for i, r := range recs {
		var ac *AuditContext
		if r.actor == nil {
			ac = NewAuditContext(nil, nil)
		} else {
			ac = &AuditContext{Actor: r.actor, CorrelationID: uuid.New()}
		}
		e, err := newAuditEntry(r.pluginID, ac, r.e, r.outcome, t0.Add(time.Duration(i)*time.Minute))
		if err != nil {
			t.Fatalf("newAuditEntry(%s) error = %v", r.name, err)
		}
		if err := persistence.ExecOne(stmtInsertAuditEntry(db, e)); err != nil {
			t.Fatalf("insert(%s) error = %v", r.name, err)
		}
		ids[e.ID] = strings.TrimSpace(r.name) // The names are padded for alignment
	}

	// Two of Alice's entries are recorded within one request
	reqID := uuid.New()
	var inReq []uuid.UUID
	for id, name := range ids {
		if name == "aliceBansBob" || name == "aliceUpdatesDomain" {
			inReq = append(inReq, id)
		}
	}
	if _, err := db.Update("cm_audit_log").Set(goqu.Record{"correlation_id": reqID}).Where(goqu.C("id").In(inReq)).Executor().Exec(); err != nil {
		t.Fatalf("Update() error = %v", err)
	}

	tests := []struct {
		name string
		f    *AuditFilter
		want []string // Newest first
	}{
		{"no filter     ", &AuditFilter{}, []string{"otherWidget", "acmeWidget", "bobSsoLogin", "aliceUpdatesDomain", "aliceBansBob", "bobLoginFailed", "aliceLogin"}},
		{"host          ", &AuditFilter{PluginIDs: []string{""}}, []string{"bobSsoLogin", "aliceUpdatesDomain", "aliceBansBob", "bobLoginFailed", "aliceLogin"}},
		{"plugin        ", &AuditFilter{PluginIDs: []string{"acme"}}, []string{"acmeWidget"}},
		{"plugin, host  ", &AuditFilter{PluginIDs: []string{"acme", ""}}, []string{"acmeWidget", "bobSsoLogin", "aliceUpdatesDomain", "aliceBansBob", "bobLoginFailed", "aliceLogin"}},
		{"action        ", &AuditFilter{Action: "auth.login"}, []string{"bobSsoLogin", "aliceLogin"}},
		{"action prefix ", &AuditFilter{Action: "auth."}, []string{"bobSsoLogin", "bobLoginFailed", "aliceLogin"}},
		{"actor         ", &AuditFilter{ActorUserID: &alice.ID}, []string{"acmeWidget", "aliceUpdatesDomain", "aliceBansBob", "aliceLogin"}},
		{"object        ", &AuditFilter{ObjectType: intf.AuditObjectUser, ObjectID: &bob.ID}, []string{"bobSsoLogin", "aliceBansBob", "bobLoginFailed"}},
		{"domain        ", &AuditFilter{DomainID: &domainID}, []string{"acmeWidget", "aliceUpdatesDomain"}},
		{"outcome       ", &AuditFilter{Outcome: intf.AuditOutcomeFailed}, []string{"bobLoginFailed"}},
		{"method        ", &AuditFilter{Method: "sso"}, []string{"bobSsoLogin"}},
		{"correlation   ", &AuditFilter{CorrelationID: &reqID}, []string{"aliceUpdatesDomain", "aliceBansBob"}},
		{"correlation, ?", &AuditFilter{CorrelationID: new(uuid.New())}, nil},
		{"from/to       ", &AuditFilter{From: new(t0.Add(time.Minute)), To: new(t0.Add(3 * time.Minute))}, []string{"aliceBansBob", "bobLoginFailed"}},
		{"audience      ", &AuditFilter{Audiences: []intf.AuditAudience{intf.AuditAudienceDomain}}, []string{"aliceUpdatesDomain"}},
		{"subject       ", &AuditFilter{SubjectID: &bob.ID}, []string{"bobSsoLogin", "aliceBansBob", "bobLoginFailed"}},
		{"subject, self ", &AuditFilter{SubjectID: &bob.ID, Audiences: []intf.AuditAudience{intf.AuditAudienceSelf}}, []string{"bobSsoLogin", "bobLoginFailed"}},
		{"unknown cursor", &AuditFilter{Before: new(uuid.New())}, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var es []*data.AuditEntry
			if err := stmtListAuditEntries(db, tt.f, sqliteJSONText).ScanStructs(&es); err != nil {
				t.Fatalf("ScanStructs() error = %v", err)
			}
			var got []string
			for _, e := range es {
				got = append(got, ids[e.ID])
			}
			if !slices.Equal(got, tt.want) {
				t.Errorf("got %v, want %v", got, tt.want)
			}
		})
	}
}

func TestStmtListAuditEntries_paging(t *testing.T) {
	db := newAuditTestDB(t)

	// Record more than two pages of entries, three at a time sharing a timestamp, as entries recorded within the same
	// instant do
	t0 := time.Date(2026, 10, 10, 12, 0, 0, 0, time.UTC)
	cnt := 2*util.ResultPageSize + 5
	var all []*data.AuditEntry
	for i := range cnt {
		e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, intf.AuditOutcomeSuccess, t0.Add(time.Duration(i/3)*time.Second))
		if err != nil {
			t.Fatalf("newAuditEntry() error = %v", err)
		}
		if err := persistence.ExecOne(stmtInsertAuditEntry(db, e)); err != nil {
			t.Fatalf("insert error = %v", err)
		}
		all = append(all, e)
	}

	// Page through them
	var got []uuid.UUID
	f := &AuditFilter{}
	for page := 0; ; page++ {
		var es []*data.AuditEntry
		if err := stmtListAuditEntries(db, f, sqliteJSONText).ScanStructs(&es); err != nil {
			t.Fatalf("page %d: ScanStructs() error = %v", page, err)
		}
		if len(es) == 0 {
			break
		}
		if page > 3 {
			t.Fatal("paging doesn't end")
		}
		for _, e := range es {
			got = append(got, e.ID)
		}
		f.Before = &es[len(es)-1].ID
	}

	// Each entry must come exactly once, newest first, the higher ID first among those recorded together
	slices.SortFunc(all, func(a, b *data.AuditEntry) int {
		if c := b.CreatedTime.Compare(a.CreatedTime); c != 0 {
			return c
		}
		return strings.Compare(b.ID.String(), a.ID.String())
	})
	var want []uuid.UUID
	for _, e := range all {
		want = append(want, e.ID)
	}
	if !slices.Equal(got, want) {
		t.Errorf("paged through %d entries in order %v, want %d in order %v", len(got), got, len(want), want)
	}
}

// insertAuditTestEntries records an entry for each of the given times, returning their IDs
func insertAuditTestEntries(t *testing.T, db *goqu.Database, times ...time.Time) []uuid.UUID {
	t.Helper()
	var ids []uuid.UUID
	for _, ts := range times {
		e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, intf.AuditOutcomeSuccess, ts)
		if err != nil {
			t.Fatalf("newAuditEntry() error = %v", err)
		}
		if err := persistence.ExecOne(stmtInsertAuditEntry(db, e)); err != nil {
			t.Fatalf("insert error = %v", err)
		}
		ids = append(ids, e.ID)
	}
	return ids
}

// auditTestEntryIDs returns the IDs of all audit entries in the database
func auditTestEntryIDs(t *testing.T, db *goqu.Database) []uuid.UUID {
	t.Helper()
	var ids []uuid.UUID
	if err := db.From("cm_audit_log").Select("id").ScanVals(&ids); err != nil {
		t.Fatalf("ScanVals() error = %v", err)
	}
	return ids
}

func TestStmtDeleteStaleAuditEntries(t *testing.T) {
	db := newAuditTestDB(t)
	cutoff := time.Date(2026, 10, 10, 12, 0, 0, 0, time.UTC)

	// Five entries before the cutoff, one right at it and one after it
	insertAuditTestEntries(t, db,
		cutoff.Add(-400*util.OneDay), cutoff.Add(-time.Hour), cutoff.Add(-time.Minute), cutoff.Add(-time.Second), cutoff.Add(-time.Millisecond))
	kept := insertAuditTestEntries(t, db, cutoff, cutoff.Add(time.Second))

	// Batches of two take three statements to get through the stale ones, and then there's nothing more to delete
	for i, want := range []int64{2, 2, 1, 0} {
		res, err := stmtDeleteStaleAuditEntries(db, cutoff, 2).Executor().Exec()
		if err != nil {
			t.Fatalf("statement #%d: Exec() error = %v", i, err)
		}
		if got, _ := res.RowsAffected(); got != want {
			t.Errorf("statement #%d deleted %d entries, want %d", i, got, want)
		}
	}
	byString := func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) }
	got := auditTestEntryIDs(t, db)
	slices.SortFunc(got, byString)
	slices.SortFunc(kept, byString)
	if !slices.Equal(got, kept) {
		t.Errorf("kept entries %v, want %v", got, kept)
	}
}

func TestValidAuditActionFilter(t *testing.T) {
	tests := []struct {
		s    string
		want bool
	}{
		{"", true},
		{"user", true},
		{"user.", true},
		{"user.ban", true},
		{"domain.ssoSecret.", true},
		{".", false},
		{"user..", false},
		{"user%", false},
		{"user_ban", false},
		{"User.ban", false},
		{strings.Repeat("a", data.MaxAuditActionLength+1), false},
	}
	for _, tt := range tests {
		t.Run(tt.s, func(t *testing.T) {
			if got := ValidAuditActionFilter(tt.s); got != tt.want {
				t.Errorf("ValidAuditActionFilter(%q) = %v, want %v", tt.s, got, tt.want)
			}
		})
	}
}

func TestAuditObjectTables_exist(t *testing.T) {
	// Build the full schema from the SQLite migrations
	db, err := sql.Open("sqlite3", ":memory:")
	if err != nil {
		t.Fatalf("sql.Open() error = %v", err)
	}
	db.SetMaxOpenConns(1) // Every connection would get a database of its own
	t.Cleanup(func() { _ = db.Close() })
	files, err := filepath.Glob("../../resources/db/sqlite3/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("filepath.Glob() = %v, %v", files, err)
	}
	slices.Sort(files)
	for _, f := range files {
		if ddl, err := os.ReadFile(f); err != nil {
			t.Fatalf("os.ReadFile(%q) error = %v", f, err)
		} else if _, err := db.Exec(string(ddl)); err != nil {
			t.Fatalf("db.Exec(%q) error = %v", f, err)
		}
	}

	// Every mapped table must exist and have an id column
	for typ, table := range auditObjectTables {
		if _, err := db.Exec(fmt.Sprintf("select id from %s limit 0", table)); err != nil {
			t.Errorf("table %q of object type %q: %v", table, typ, err)
		}
	}
}

func TestScrubAuditUser(t *testing.T) {
	withAuditConfig(t, false, true)
	db := newAuditTestDB(t)
	alice := data.NewUser("alice@example.com", "Alice")
	bob := data.NewUser("bob@example.com", "Bob")
	su := data.NewUser("root@example.com", "Root")
	domainID := uuid.New()

	// Record an entry made by the given actor (nil for anonymous) from the given IP, returning its ID
	record := func(actor *data.User, ip string, e *AuditEvent) uuid.UUID {
		t.Helper()
		ac := &AuditContext{Actor: actor, IP: ip, CorrelationID: uuid.New()}
		if actor == nil {
			ac.Actor = data.AnonymousUser
		}
		entry, err := newAuditEntry("", ac, e, intf.AuditOutcomeSuccess, time.Now().UTC())
		if err != nil {
			t.Fatalf("newAuditEntry() error = %v", err)
		}
		if err := persistence.ExecOne(stmtInsertAuditEntry(db, entry)); err != nil {
			t.Fatalf("insert error = %v", err)
		}
		return entry.ID
	}
	unknownEmail := func(email string) *AuditEvent {
		return &AuditEvent{Action: "auth.loginFailed", ObjectType: intf.AuditObjectUser, ObjectName: email}
	}
	changes := data.AuditChanges{}.
		Add("email", "alice@old.example.com", "alice@example.com").
		Add("name", "Al", "Alice").
		Add("isSuperuser", false, true).
		AddSecret("password", true).
		Details()

	idLogin := record(alice, "10.0.0.1", AuditUserEvent("auth.login", alice, nil))
	idUpdate := record(su, "10.0.0.9", AuditUserEvent("user.update", alice, changes))
	idFailed := record(nil, "10.0.0.2", AuditUserEvent("auth.loginFailed", alice, nil))
	idUnknown := record(nil, "10.0.0.3", unknownEmail("ALICE@Example.com"))
	idDomain := record(alice, "10.0.0.1", AuditDomainEvent("domain.update", &data.Domain{ID: domainID, Host: "example.com"}, nil))
	idBob := record(bob, "10.0.0.4", AuditUserEvent("auth.login", bob, nil))
	idBobUpdate := record(su, "10.0.0.9", AuditUserEvent("user.update", bob, changes))
	idOtherUnknown := record(nil, "10.0.0.5", unknownEmail("carol@example.com"))
	idMail := record(nil, "", AuditMailEvent("acme:mailHello", &alice.ID, &domainID, alice.Name, alice.Email))

	// Snapshot the entries before
	get := func(id uuid.UUID) *data.AuditEntry {
		t.Helper()
		var e data.AuditEntry
		if ok, err := db.From("cm_audit_log").Where(goqu.C("id").Eq(id)).ScanStruct(&e); err != nil || !ok {
			t.Fatalf("ScanStruct(%s) = %v, %v", id, ok, err)
		}
		return &e
	}
	before := map[uuid.UUID]*data.AuditEntry{}
	for _, id := range []uuid.UUID{idLogin, idUpdate, idFailed, idUnknown, idDomain, idBob, idBobUpdate, idOtherUnknown, idMail} {
		before[id] = get(id)
	}

	if err := scrubAuditUser(db, sqliteJSONText, alice); err != nil {
		t.Fatalf("scrubAuditUser() error = %v", err)
	}

	// want describes what an entry is to look like after the scrub, as a change of the entry before it
	tests := []struct {
		name string
		id   uuid.UUID
		want func(e *data.AuditEntry)
	}{
		{"own sign-in", idLogin, func(e *data.AuditEntry) { e.ActorName, e.ObjectName, e.IP = "", "", sql.NullString{} }},
		{"edit by a superuser keeps their IP", idUpdate, func(e *data.AuditEntry) {
			e.ObjectName = ""
			e.Details = `{"changes":[{"key":"email"},{"key":"name"},{"key":"isSuperuser","new":true,"old":false},{"key":"password"}]}`
		}},
		{"anonymous attempt on the account", idFailed, func(e *data.AuditEntry) { e.ObjectName, e.IP = "", sql.NullString{} }},
		{"attempt with the email, any case", idUnknown, func(e *data.AuditEntry) { e.ObjectName, e.IP = "", sql.NullString{} }},
		{"own action on a domain", idDomain, func(e *data.AuditEntry) { e.ActorName, e.IP = "", sql.NullString{} }},
		{"another user's sign-in", idBob, func(*data.AuditEntry) {}},
		{"another user's edit", idBobUpdate, func(*data.AuditEntry) {}},
		{"attempt with another email", idOtherUnknown, func(*data.AuditEntry) {}},
		{"mail sent to the user", idMail, func(e *data.AuditEntry) { e.ObjectName = "" }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			want := *before[tt.id]
			tt.want(&want)
			got := get(tt.id)

			// Times come back in a location of their own
			got.CreatedTime = want.CreatedTime
			if *got != want {
				t.Errorf("entry = %+v, want %+v", *got, want)
			}
		})
	}

	// IDs stay, so that the entries still tell what the account did
	if e := get(idLogin); !e.ActorUserID.Valid || e.ActorUserID.UUID != alice.ID || !e.ObjectID.Valid || e.ObjectID.UUID != alice.ID {
		t.Errorf("IDs not kept: actor %v, object %v", e.ActorUserID, e.ObjectID)
	}
}

func TestAuditLog_correlationIDIndex(t *testing.T) {
	// The correlation ID filter relies on an index, in both dialects
	for _, dialect := range []string{"postgres", "sqlite3"} {
		ddl, err := os.ReadFile(fmt.Sprintf("../../resources/db/%s/0011-audit-log.sql", dialect))
		if err != nil {
			t.Fatalf("os.ReadFile() error = %v", err)
		}
		if !regexp.MustCompile(`(?m)^create index \w+ +on cm_audit_log \(correlation_id\b`).Match(ddl) {
			t.Errorf("%s: no index on cm_audit_log.correlation_id", dialect)
		}
	}

	// And SQLite actually uses it
	db := newAuditTestDB(t)
	sqlText, args, err := stmtListAuditEntries(db, &AuditFilter{CorrelationID: new(uuid.New())}, sqliteJSONText).Prepared(true).ToSQL()
	if err != nil {
		t.Fatalf("ToSQL() error = %v", err)
	}
	rows, err := db.Db.(*sql.DB).Query("explain query plan "+sqlText, args...)
	if err != nil {
		t.Fatalf("Query() error = %v", err)
	}
	defer rows.Close()
	var plan strings.Builder
	for rows.Next() {
		var id, parent, notUsed int
		var detail string
		if err := rows.Scan(&id, &parent, &notUsed, &detail); err != nil {
			t.Fatalf("Scan() error = %v", err)
		}
		plan.WriteString(detail + "\n")
	}
	if !strings.Contains(plan.String(), "idx_audit_log_correlation_id") {
		t.Errorf("query plan doesn't use the index:\n%s", plan.String())
	}
}
