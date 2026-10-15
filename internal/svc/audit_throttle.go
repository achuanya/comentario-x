package svc

import (
	"slices"
	"strings"
	"sync"
	"time"

	"gitlab.com/comentario/comentario/internal/data"
)

// auditThrottle caps the number of entries recorded about repeatable events anyone can cause, such as failed sign-ins,
// both per requester IP and in total, over a fixed window. An entry beyond either cap is only counted, and the counts
// are recorded as one summary entry per action once the window closes. This keeps a flood of such requests from
// growing the audit log without limit.
//
// The IP is the one the request carries, which can come from a header a client can forge, so the per-IP cap is only
// good at keeping a single noisy client from using up the budget; it's the total cap that bounds the growth. Like
// webhookRateLimiter, the throttle is per process: with n instances, the effective caps are n times the ones below
type auditThrottle struct {
	mu         sync.Mutex
	frec       func(*AuditEvent)                   // Function to execute logging of an event
	maxPerIP   int                                 // Maximum number of entries per IP in a window
	maxTotal   int                                 // Maximum number of entries in a window
	start      time.Time                           // When the current window started
	total      int                                 // Number of entries let through in the current window
	perIP      map[string]int                      // Number of entries let through in the current window, per IP
	suppressed map[string]*auditThrottleSuppressed // Entries held back in the current window, per action
	quit       chan struct{}                       // Closed to stop the routine closing the windows
	wg         sync.WaitGroup                      // Wait group for the routine closing the windows
}

const (
	auditThrottleWindow   = 15 * time.Minute // Window over which throttled audit entries are counted and summarised
	auditThrottleMaxPerIP = 10               // Maximum number of throttled audit entries per requester IP in a window
	auditThrottleMaxTotal = 100              // Maximum number of throttled audit entries in a window
)

// auditThrottleSuppressed counts entries held back about one action
type auditThrottleSuppressed struct {
	objectType string // Type of the object the entries are about
	count      int    // Number of entries held back
}

// newAuditThrottle returns a new auditThrottle with the standard caps
func newAuditThrottle(frec func(*AuditEvent)) *auditThrottle {
	return &auditThrottle{
		frec:     frec,
		maxPerIP: auditThrottleMaxPerIP,
		maxTotal: auditThrottleMaxTotal,
		start:    time.Now().UTC(),
	}
}

// allow registers an entry about the given event, requested from the given IP, and returns whether it may be recorded
func (t *auditThrottle) allow(ip string, e *AuditEvent) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	// Count the entry only while there's room for it, so that a requester hammering the cap doesn't eat into the budget
	if t.total >= t.maxTotal || t.perIP[ip] >= t.maxPerIP {
		s, ok := t.suppressed[e.Action]
		if !ok {
			if t.suppressed == nil {
				t.suppressed = map[string]*auditThrottleSuppressed{}
			}
			s = &auditThrottleSuppressed{objectType: e.ObjectType}
			t.suppressed[e.Action] = s
		}
		s.count++
		return false
	}
	if t.perIP == nil {
		t.perIP = map[string]int{}
	}
	t.perIP[ip]++
	t.total++
	return true
}

// rollover closes the current window, starting a new one at the given time, and returns the events summarising the
// entries held back in the closed one, ordered by action
func (t *auditThrottle) rollover(now time.Time) []*AuditEvent {
	t.mu.Lock()
	defer t.mu.Unlock()
	var res []*AuditEvent
	for action, s := range t.suppressed {
		res = append(res, &AuditEvent{
			Action:     action,
			ObjectType: s.objectType,
			MsgID:      auditMsgID(action) + "Summary",
			Details:    data.AuditDetails{"count": s.count, "since": t.start},
		})
	}
	slices.SortFunc(res, func(a, b *AuditEvent) int { return strings.Compare(a.Action, b.Action) })
	t.start, t.total, t.perIP, t.suppressed = now, 0, nil, nil
	return res
}

// reset discards all accumulated counters without summarising them, starting a new window
func (t *auditThrottle) reset() {
	_ = t.rollover(time.Now().UTC())
}

// run starts a routine closing a window every auditThrottleWindow and passing its summary events to the record
// function, which it also does for the last window on shutdown
func (t *auditThrottle) run() {
	t.reset()
	t.quit = make(chan struct{})
	t.wg.Go(func() {
		tk := time.NewTicker(auditThrottleWindow)
		defer tk.Stop()
		for {
			select {
			case <-tk.C:
			case <-t.quit:
				t.summarise()
				return
			}
			t.summarise()
		}
	})
}

// summarise closes the current window and passes its summary events to the record function
func (t *auditThrottle) summarise() {
	for _, e := range t.rollover(time.Now().UTC()) {
		t.frec(e)
	}
}

// shutdown stops the routine started by run(), once it has summarised the last window. Does nothing if it isn't running
func (t *auditThrottle) shutdown() {
	if t.quit != nil {
		close(t.quit)
		t.wg.Wait()
		t.quit = nil
	}
}
