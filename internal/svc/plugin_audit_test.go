package svc

import (
	"errors"
	"maps"
	"testing"
	"time"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/data"
)

func Test_auditPluginDetails(t *testing.T) {
	tests := []struct {
		name    string
		e       *intf.AuditEvent
		want    data.AuditDetails
		wantErr bool
	}{
		{"nothing           ", &intf.AuditEvent{}, data.AuditDetails{}, false},
		{"params            ", &intf.AuditEvent{Msg: intf.NewMsg("m").WithParams("Plan", "Pro")}, data.AuditDetails{"Plan": "Pro"}, false},
		{"params and details", &intf.AuditEvent{Msg: intf.NewMsg("m").WithParams("Plan", "Pro"), Details: map[string]any{"plan": "pro"}}, data.AuditDetails{"Plan": "Pro", "plan": "pro"}, false},
		{"params, nil detail", &intf.AuditEvent{Msg: intf.NewMsg("m").WithParams("Plan", "Pro"), Details: (*struct{})(nil)}, data.AuditDetails{"Plan": "Pro"}, false},
		{"param repeats key ", &intf.AuditEvent{Msg: intf.NewMsg("m").WithParams("plan", "Pro"), Details: map[string]any{"plan": "pro"}}, nil, true},
		{"array             ", &intf.AuditEvent{Details: []int{1, 2}}, nil, true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := auditPluginDetails(tt.e)
			if tt.wantErr {
				if !errors.Is(err, ErrInvalidAuditEvent) {
					t.Errorf("auditPluginDetails() error = %v, want it to wrap ErrInvalidAuditEvent", err)
				}
				return
			}
			if err != nil {
				t.Fatalf("auditPluginDetails() error = %v", err)
			}
			if !maps.Equal(got, tt.want) {
				t.Errorf("auditPluginDetails() = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func TestPluginAuditLog_entryIsThePlugins(t *testing.T) {
	// Entries recorded through one log carry the log's plugin ID, whatever they say, and those naming no correlation ID
	// share its own. No actor and no object to look up means the host isn't consulted
	withAuditConfig(t, false, false)
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	domainID := uuid.New()
	tests := []struct {
		name      string
		e         *intf.AuditEvent
		wantKind  intf.AuditActorKind
		wantMsgID string
	}{
		{"system   ", &intf.AuditEvent{Action: "plan.comp", ObjectType: "plan", Msg: intf.NewMsg("auditPlanGranted")}, intf.AuditActorSystem, "auditPlanGranted"},
		{"anonymous", &intf.AuditEvent{Action: "plan.comp", ObjectType: "plan", IP: "10.1.2.3"}, intf.AuditActorAnonymous, "auditPlanComp"},
		{"domain   ", &intf.AuditEvent{Action: "plan.comp", ObjectType: "plan", DomainID: &domainID, Audience: intf.AuditAudienceDomain}, intf.AuditActorSystem, "auditPlanComp"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ac, ev, err := l.event(tt.e)
			if err != nil {
				t.Fatalf("event() error = %v", err)
			}
			e, err := newAuditEntry(l.as.pluginID, ac, ev, intf.AuditOutcomeSuccess, time.Now())
			if err != nil {
				t.Fatalf("newAuditEntry() error = %v", err)
			}
			if e.PluginID != "acme" {
				t.Errorf("PluginID = %q, want \"acme\"", e.PluginID)
			}
			if e.CorrelationID != l.crid {
				t.Errorf("CorrelationID = %s, want the log's %s", e.CorrelationID, l.crid)
			}
			if e.ActorKind != tt.wantKind {
				t.Errorf("ActorKind = %q, want %q", e.ActorKind, tt.wantKind)
			}
			if e.MsgID != tt.wantMsgID {
				t.Errorf("MsgID = %q, want %q", e.MsgID, tt.wantMsgID)
			}
		})
	}
}

func TestPluginAuditLog_entryCorrelationID(t *testing.T) {
	// An entry naming a correlation ID, such as that of the request it's recorded for, shares it with the host's entries;
	// any other takes the log's
	withAuditConfig(t, false, false)
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	crid := uuid.New()
	tests := []struct {
		name string
		id   *uuid.UUID
		want uuid.UUID
	}{
		{"own ", &crid, crid},
		{"none", nil, l.crid},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ac, _, err := l.event(&intf.AuditEvent{Action: "plan.comp", ObjectType: "plan", CorrelationID: tt.id})
			if err != nil {
				t.Fatalf("event() error = %v", err)
			}
			if ac.CorrelationID != tt.want {
				t.Errorf("CorrelationID = %s, want %s", ac.CorrelationID, tt.want)
			}
		})
	}
}

func TestPluginAuditLog_CorrelationID(t *testing.T) {
	// What the log tells a plugin is the ID its entries naming none get, so the plugin can tie other entries to them
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	if got := l.CorrelationID(); got != l.crid || got == uuid.Nil {
		t.Errorf("CorrelationID() = %s, want the log's %s", got, l.crid)
	}
	if other := newPluginAuditLog(&auditService{pluginID: "acme"}); other.CorrelationID() == l.CorrelationID() {
		t.Errorf("CorrelationID() = %s for two logs, want each its own", l.CorrelationID())
	}
}

func TestPluginAuditLog_invalidEntry(t *testing.T) {
	withAuditConfig(t, false, false)
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	// What the host validates for its own entries as well is up to newAuditEntry(), which the log hands the entry to;
	// these are refused by the log itself
	for name, e := range map[string]*intf.AuditEvent{
		"nil          ": nil,
		"array        ": {Action: "plan.comp", ObjectType: "plan", Details: []int{1}},
		"param repeats": {Action: "plan.comp", ObjectType: "plan", Msg: intf.NewMsg("m").WithParams("n", 1), Details: map[string]any{"n": 2}},
	} {
		t.Run(name, func(t *testing.T) {
			// Neither reaches the database, which the service has none of here
			if err := l.Record(e); !errors.Is(err, ErrInvalidAuditEvent) {
				t.Errorf("Record() error = %v, want it to wrap ErrInvalidAuditEvent", err)
			}
			if err := l.RecordDetached(e, intf.AuditOutcomeDenied); !errors.Is(err, ErrInvalidAuditEvent) {
				t.Errorf("RecordDetached() error = %v, want it to wrap ErrInvalidAuditEvent", err)
			}
		})
	}
}

func TestPluginAuditLog_disabled(t *testing.T) {
	// With the audit log disabled nothing is looked up or recorded: the actor would otherwise be fetched through a
	// service there's no database behind
	withAuditConfig(t, true, false)
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	e := &intf.AuditEvent{Action: "plan.comp", ObjectType: "user", ObjectID: new(uuid.New()), ActorUserID: new(uuid.New())}
	if err := l.Record(e); err != nil {
		t.Errorf("Record() error = %v", err)
	}
	if err := l.RecordDetached(e, intf.AuditOutcomeDenied); err != nil {
		t.Errorf("RecordDetached() error = %v", err)
	}
}

func TestPluginAuditLog_List_invalidFilter(t *testing.T) {
	// An invalid filter is refused before the database is reached
	l := newPluginAuditLog(&auditService{pluginID: "acme"})
	for name, f := range map[string]*intf.AuditFilter{
		"another plugin": {PluginID: new("other")},
		"bad action    ": {Action: "plan_comp"},
		"bad cursor    ": {Before: "page-2"},
	} {
		t.Run(name, func(t *testing.T) {
			if _, _, err := l.List(f); !errors.Is(err, ErrInvalidAuditFilter) {
				t.Errorf("List() error = %v, want it to wrap ErrInvalidAuditFilter", err)
			}
		})
	}
}
