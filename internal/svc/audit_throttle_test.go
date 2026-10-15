package svc

import (
	"reflect"
	"sync"
	"testing"
	"time"

	"gitlab.com/comentario/comentario/internal/data"
)

// newTestAuditThrottle returns a new auditThrottle passing summary events to the given function, with the given caps in
// place of the standard ones
func newTestAuditThrottle(frec func(*AuditEvent), maxPerIP, maxTotal int) *auditThrottle {
	th := newAuditThrottle(frec)
	th.maxPerIP, th.maxTotal = maxPerIP, maxTotal
	return th
}

func TestAuditThrottle_allow(t *testing.T) {
	failed := &AuditEvent{Action: "auth.loginFailed", ObjectType: data.AuditObjectUser}
	other := &AuditEvent{Action: "auth.other", ObjectType: data.AuditObjectUser}

	th := newTestAuditThrottle(nil, 2, 5)

	// The per-IP cap is per IP: exhausting it on one leaves the other ones alone
	for i := range 2 {
		if !th.allow("10.0.0.1", failed) {
			t.Errorf("allow() = false for entry %d, want true", i+1)
		}
	}
	if th.allow("10.0.0.1", failed) {
		t.Error("allow() = true past the per-IP cap, want false")
	}
	if th.allow("10.0.0.1", other) {
		t.Error("allow() = true past the per-IP cap for another action, want false")
	}

	// A held back entry doesn't count, so the remaining budget is all there for other IPs
	for _, ip := range []string{"10.0.0.2", "10.0.0.2", "10.0.0.3"} {
		if !th.allow(ip, failed) {
			t.Errorf("allow() = false for %s within the caps, want true", ip)
		}
	}

	// The total cap is now reached, so even a fresh IP is held back
	if th.allow("10.0.0.4", failed) {
		t.Error("allow() = true past the total cap, want false")
	}

	// Every held back entry is counted per action
	got := map[string]any{}
	for _, e := range th.rollover(time.Now()) {
		got[e.Action] = e.Details["count"]
	}
	if want := map[string]any{"auth.loginFailed": 2, "auth.other": 1}; !reflect.DeepEqual(got, want) {
		t.Errorf("held back counts = %v, want %v", got, want)
	}
}

func TestAuditThrottle_rollover(t *testing.T) {
	failed := &AuditEvent{Action: "auth.loginFailed", ObjectType: data.AuditObjectUser}
	other := &AuditEvent{Action: "auth.other", ObjectType: data.AuditObjectDomain}
	t0 := time.Date(2026, 10, 14, 12, 0, 0, 0, time.UTC)
	t1 := t0.Add(15 * time.Minute)

	th := newTestAuditThrottle(nil, 1, 10)
	th.thr.Reset(t0)

	// Nothing held back means no summary
	th.allow("10.0.0.1", failed)
	if got := th.rollover(t0); got != nil {
		t.Errorf("rollover() = %v, want nil", got)
	}

	// The summary has an event per action held back, ordered by action. Taking it doesn't reset the window, so the
	// IP's cap stays exhausted
	th.allow("10.0.0.1", other)
	th.allow("10.0.0.1", other)
	th.allow("10.0.0.1", failed)
	th.allow("10.0.0.1", failed)
	th.allow("10.0.0.1", failed)
	want := []*AuditEvent{
		{
			Action:     "auth.loginFailed",
			ObjectType: data.AuditObjectUser,
			MsgID:      "auditAuthLoginFailedSummary",
			Details:    data.AuditDetails{"count": 3, "since": t0},
		},
		{
			Action:     "auth.other",
			ObjectType: data.AuditObjectDomain,
			MsgID:      "auditAuthOtherSummary",
			Details:    data.AuditDetails{"count": 2, "since": t0},
		},
	}
	if got := th.rollover(t1); !reflect.DeepEqual(got, want) {
		t.Errorf("rollover() = %v, want %v", got, want)
	}

	// The next summary starts afresh
	th.allow("10.0.0.1", failed)
	want = []*AuditEvent{{
		Action:     "auth.loginFailed",
		ObjectType: data.AuditObjectUser,
		MsgID:      "auditAuthLoginFailedSummary",
		Details:    data.AuditDetails{"count": 1, "since": t1},
	}}
	if got := th.rollover(t1.Add(time.Minute)); !reflect.DeepEqual(got, want) {
		t.Errorf("rollover() = %v, want %v", got, want)
	}
}

func TestAuditThrottle_reset(t *testing.T) {
	e := &AuditEvent{Action: "auth.loginFailed", ObjectType: data.AuditObjectUser}
	th := newTestAuditThrottle(nil, 1, 1)
	th.allow("10.0.0.1", e)
	th.allow("10.0.0.1", e)

	// Resetting discards the counters without a summary
	th.reset()
	if got := th.rollover(time.Now()); got != nil {
		t.Errorf("rollover() after reset() = %v, want nil", got)
	}
	if !th.allow("10.0.0.1", e) {
		t.Error("allow() = false after reset(), want true")
	}
}

func TestAuditThrottle_shutdownSummarises(t *testing.T) {
	e := &AuditEvent{Action: "auth.loginFailed", ObjectType: data.AuditObjectUser}
	var mu sync.Mutex
	var got []*AuditEvent
	th := newTestAuditThrottle(
		func(e *AuditEvent) {
			mu.Lock()
			defer mu.Unlock()
			got = append(got, e)
		},
		1,
		1)
	th.run()
	th.allow("10.0.0.1", e)
	th.allow("10.0.0.1", e)

	// The window still open on shutdown is summarised
	th.shutdown()
	if len(got) != 1 || got[0].Details["count"] != 1 {
		t.Errorf("summaries recorded on shutdown = %v, want one with a count of 1", got)
	}

	// A second shutdown is harmless
	th.shutdown()
}

func TestAuditService_RecordThrottled_heldBack(t *testing.T) {
	e := &AuditEvent{Action: "auth.loginFailed", ObjectType: data.AuditObjectUser}
	th := newTestAuditThrottle(nil, 1, 1)
	th.allow("10.0.0.1", e)

	// A held back entry doesn't reach the database: the service has none, so it would panic otherwise
	s := &auditService{throttle: th}
	if err := s.RecordThrottled(&AuditContext{IP: "10.0.0.1"}, e, data.AuditOutcomeFailed); err != nil {
		t.Errorf("RecordThrottled() = %v, want nil", err)
	}
	if got := th.rollover(time.Now()); len(got) != 1 || got[0].Details["count"] != 1 {
		t.Errorf("summaries = %v, want one with a count of 1", got)
	}
}
