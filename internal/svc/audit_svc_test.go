package svc

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/doug-martin/goqu/v9/exp"
	"github.com/google/uuid"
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
		{"details too long, host      ", "", ac, with(func(e *AuditEvent) { e.Details = map[string]any{"x": strings.Repeat("a", data.MaxAuditDetailsLength)} }), data.AuditOutcomeSuccess, false},
		{"details too long, plugin    ", "acme", ac, with(func(e *AuditEvent) { e.Details = map[string]any{"x": strings.Repeat("a", data.MaxAuditDetailsLength)} }), data.AuditOutcomeSuccess, true},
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

func Test_newAuditEntry_detailsAreShrunk(t *testing.T) {
	// The host's details too long have their strings cut down until they fit, keeping numbers as they are; with too
	// many values to cut down, only the mark is left
	ac := NewSystemAuditContext()
	long := strings.Repeat("<é>", data.MaxAuditDetailsLength/4)
	many := map[string]any{}
	for i := range data.MaxAuditDetailsLength / 8 {
		many[fmt.Sprintf("key%06d", i)] = "value"
	}
	tests := []struct {
		name    string
		details map[string]any
		want    func(m map[string]any) bool
	}{
		{"fits as it is ", map[string]any{"a": "<b>"}, func(m map[string]any) bool { return m["a"] == "<b>" && m["truncated"] == nil }},
		{"long values   ", map[string]any{"changes": AuditChanges{}.Add("x", long, long+"!"), "n": 2000000}, func(m map[string]any) bool {
			c := m["changes"].([]any)[0].(map[string]any)
			return m["truncated"] == true && m["n"] == json.Number("2000000") && len(c["old"].(string)) <= 1024 &&
				strings.HasPrefix(c["new"].(string), "<é><é>") && strings.HasSuffix(c["new"].(string), "…")
		}},
		{"too many keys ", many, func(m map[string]any) bool { return len(m) == 1 && m["truncated"] == true }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e, err := newAuditEntry("", ac, &AuditEvent{Action: "x", ObjectType: "y", Details: tt.details}, data.AuditOutcomeSuccess, time.Now())
			if err != nil {
				t.Fatalf("newAuditEntry() error = %v", err)
			}
			if len(e.Details) > data.MaxAuditDetailsLength {
				t.Errorf("Details are %d bytes long, want at most %d", len(e.Details), data.MaxAuditDetailsLength)
			}
			dec := json.NewDecoder(strings.NewReader(e.Details))
			dec.UseNumber()
			var m map[string]any
			if err := dec.Decode(&m); err != nil {
				t.Fatalf("Details aren't a JSON object: %v", err)
			}
			if !tt.want(m) {
				t.Errorf("Details = %.300s", e.Details)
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
		outcome  data.AuditOutcome
	}
	recs := []rec{
		{"aliceLogin        ", "", alice, AuditUserEvent("auth.login", alice, map[string]any{"method": "local"}).WithAudience(data.AuditAudienceSelf), data.AuditOutcomeSuccess},
		{"bobLoginFailed    ", "", nil, AuditUserEvent("auth.loginFailed", bob, nil).WithAudience(data.AuditAudienceSelf), data.AuditOutcomeFailed},
		{"aliceBansBob      ", "", alice, AuditUserEvent("user.ban", bob, nil), data.AuditOutcomeSuccess},
		{"aliceUpdatesDomain", "", alice, &AuditEvent{Action: "domain.update", ObjectType: data.AuditObjectDomain, ObjectID: &domainID, DomainID: &domainID, Audience: data.AuditAudienceDomain}, data.AuditOutcomeSuccess},
		{"bobSsoLogin       ", "", bob, AuditUserEvent("auth.login", bob, map[string]any{"method": "sso"}).WithAudience(data.AuditAudienceSelf), data.AuditOutcomeSuccess},
		{"acmeWidget        ", "acme", alice, &AuditEvent{Action: "widget.paint", ObjectType: "widget", DomainID: &domainID}, data.AuditOutcomeSuccess},
		{"otherWidget       ", "other", nil, &AuditEvent{Action: "widget.paint", ObjectType: "widget"}, data.AuditOutcomeSuccess},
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
		{"object        ", &AuditFilter{ObjectType: data.AuditObjectUser, ObjectID: &bob.ID}, []string{"bobSsoLogin", "aliceBansBob", "bobLoginFailed"}},
		{"domain        ", &AuditFilter{DomainID: &domainID}, []string{"acmeWidget", "aliceUpdatesDomain"}},
		{"outcome       ", &AuditFilter{Outcome: data.AuditOutcomeFailed}, []string{"bobLoginFailed"}},
		{"method        ", &AuditFilter{Method: "sso"}, []string{"bobSsoLogin"}},
		{"from/to       ", &AuditFilter{From: new(t0.Add(time.Minute)), To: new(t0.Add(3 * time.Minute))}, []string{"aliceBansBob", "bobLoginFailed"}},
		{"audience      ", &AuditFilter{Audiences: []data.AuditAudience{data.AuditAudienceDomain}}, []string{"aliceUpdatesDomain"}},
		{"subject       ", &AuditFilter{SubjectID: &bob.ID}, []string{"bobSsoLogin", "aliceBansBob", "bobLoginFailed"}},
		{"subject, self ", &AuditFilter{SubjectID: &bob.ID, Audiences: []data.AuditAudience{data.AuditAudienceSelf}}, []string{"bobSsoLogin", "bobLoginFailed"}},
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
		e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, data.AuditOutcomeSuccess, t0.Add(time.Duration(i/3)*time.Second))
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
		e, err := newAuditEntry("", NewSystemAuditContext(), &AuditEvent{Action: "x", ObjectType: "y"}, data.AuditOutcomeSuccess, ts)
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
