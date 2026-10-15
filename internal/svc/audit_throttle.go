package svc

import (
	"cmp"
	"slices"
	"strings"
	"sync"
	"time"

	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// auditThrottle caps the number of entries recorded about repeatable events anyone can cause, such as failed sign-ins,
// both per requester IP and in total, over a fixed window. An entry beyond either cap is only counted, and the counts
// are recorded as one summary entry per action at the end of every window. This keeps a flood of such requests from
// growing the audit log without limit.
//
// The IP is the one the request carries, which can come from a header a client can forge, so the per-IP cap is only
// good at keeping a single noisy client from using up the budget; it's the total cap that bounds the growth. Like any
// util.Throttle, it's per process: with n instances, the effective caps are n times the ones below
type auditThrottle struct {
	thr      *util.Throttle[string, auditThrottleTag] // Throttle counting the entries per IP
	frec     func(*AuditEvent)                        // Function to execute logging of an event
	maxPerIP int                                      // Maximum number of entries per IP in a window
	maxTotal int                                      // Maximum number of entries in a window
	quit     chan struct{}                            // Closed to stop the routine closing the windows
	wg       sync.WaitGroup                           // Wait group for the routine closing the windows
}

const (
	auditThrottleWindow   = 15 * time.Minute // Window over which throttled audit entries are counted and summarised
	auditThrottleMaxPerIP = 10               // Maximum number of throttled audit entries per requester IP in a window
	auditThrottleMaxTotal = 100              // Maximum number of throttled audit entries in a window
)

// auditThrottleTag identifies the entries held back that are summarised together
type auditThrottleTag struct {
	action     string // Action the entries are about
	objectType string // Type of the object the entries are about
}

// newAuditThrottle returns a new auditThrottle with the standard caps
func newAuditThrottle(frec func(*AuditEvent)) *auditThrottle {
	return &auditThrottle{
		thr:      util.NewThrottle[string, auditThrottleTag](auditThrottleWindow),
		frec:     frec,
		maxPerIP: auditThrottleMaxPerIP,
		maxTotal: auditThrottleMaxTotal,
	}
}

// allow registers an entry about the given event, requested from the given IP, and returns whether it may be recorded
func (t *auditThrottle) allow(ip string, e *AuditEvent) bool {
	return t.thr.Allow(ip, auditThrottleTag{e.Action, e.ObjectType}, t.maxPerIP, t.maxTotal, time.Now().UTC())
}

// rollover takes the tally of the entries held back since the previous rollover, starting a new one at the given time,
// and returns the events summarising it, ordered by action and object type
func (t *auditThrottle) rollover(now time.Time) []*AuditEvent {
	since, held := t.thr.TakeHeld(now)
	var res []*AuditEvent
	for tag, count := range held {
		res = append(res, &AuditEvent{
			Action:     tag.action,
			ObjectType: tag.objectType,
			MsgID:      auditMsgID(tag.action) + "Summary",
			Details:    data.AuditDetails{"count": count, "since": since},
		})
	}
	slices.SortFunc(res, func(a, b *AuditEvent) int {
		return cmp.Or(strings.Compare(a.Action, b.Action), strings.Compare(a.ObjectType, b.ObjectType))
	})
	return res
}

// reset discards all accumulated counters without summarising them
func (t *auditThrottle) reset() {
	t.thr.Reset(time.Now().UTC())
}

// run starts a routine summarising the entries held back every auditThrottleWindow and passing the summary events to
// the record function, which it also does for the last window on shutdown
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

// summarise passes the events summarising the entries held back so far to the record function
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
