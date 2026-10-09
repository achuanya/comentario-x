package plugin

import (
	"reflect"
	"testing"
)

func TestNotificationEvent_AddNotification(t *testing.T) {
	tests := []struct {
		name string
		add  func(e *NotificationEvent)
		want []Notification
	}{
		{
			"no notifications",
			func(*NotificationEvent) {},
			nil,
		},
		{
			"no namespace means the host's own message",
			func(e *NotificationEvent) { e.AddNotification(NotificationInfo, "foo", "") },
			[]Notification{{Severity: NotificationInfo, ID: "foo"}},
		},
		{
			"namespaced",
			func(e *NotificationEvent) {
				e.SetNotificationNamespace("plug:")
				e.AddNotification(NotificationWarning, "foo", "details")
			},
			[]Notification{{Severity: NotificationWarning, ID: "plug:foo", Details: "details"}},
		},
		{
			"namespace change applies to subsequent notifications only",
			func(e *NotificationEvent) {
				e.SetNotificationNamespace("one:")
				e.AddNotification(NotificationError, "foo", "")
				e.SetNotificationNamespace("two:")
				e.AddNotification(NotificationInfo, "bar", "")
			},
			[]Notification{{Severity: NotificationError, ID: "one:foo"}, {Severity: NotificationInfo, ID: "two:bar"}},
		},
		{
			"cleared namespace returns to the host's",
			func(e *NotificationEvent) {
				e.SetNotificationNamespace("plug:")
				e.AddNotification(NotificationWarning, "foo", "")
				e.SetNotificationNamespace("")
				e.AddNotification(NotificationWarning, "bar", "")
			},
			[]Notification{{Severity: NotificationWarning, ID: "plug:foo"}, {Severity: NotificationWarning, ID: "bar"}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			e := &NotificationEvent{}
			tt.add(e)
			if got := e.Notifications(); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("Notifications() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDomainBeforeEmbedCommentListEvent_NotificationCollector(t *testing.T) {
	// The event has to be usable as a NotificationCollector: it's the interface the host recognises it by
	var nc NotificationCollector = &DomainBeforeEmbedCommentListEvent{}
	nc.SetNotificationNamespace("plug:")
	nc.AddNotification(NotificationWarning, "suspension-pending", "2026-10-01")
	want := []Notification{{Severity: NotificationWarning, ID: "plug:suspension-pending", Details: "2026-10-01"}}
	if got := nc.Notifications(); !reflect.DeepEqual(got, want) {
		t.Errorf("Notifications() = %v, want %v", got, want)
	}
}

func TestAttrsUpdateEvent_PluginAttrChanges(t *testing.T) {
	e := &AttrsUpdateEvent{}
	e.SetAttrChanges([]AttrChange{
		{Key: "host", OldValue: "1", NewValue: "2"},
		{Key: "acme/glue", OldValue: "", NewValue: "pro"},
		{Key: "acmeco/glue", OldValue: "a", NewValue: "b"},
		{Key: "acme/duct.tape", OldValue: "x", NewValue: ""},
	})
	tests := []struct {
		name     string
		pluginID string
		want     []AttrChange
	}{
		{"own attributes, de-prefixed ", "acme", []AttrChange{{"glue", "", "pro"}, {"duct.tape", "x", ""}}},
		{"not mistaken for a longer ID", "acmeco", []AttrChange{{"glue", "a", "b"}}},
		{"no attributes of the plugin ", "other", nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := e.PluginAttrChanges(tt.pluginID); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("PluginAttrChanges(%q) = %v, want %v", tt.pluginID, got, tt.want)
			}
		})
	}

	// The event's own changes are left intact
	if k := e.AttrChanges()[1].Key; k != "acme/glue" {
		t.Errorf("AttrChanges()[1].Key = %q after PluginAttrChanges(), want it intact", k)
	}
}
