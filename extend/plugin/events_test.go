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
