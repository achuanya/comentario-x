package svc

import (
	"cmp"
	"slices"
	"strings"
	"sync"
	"time"

	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// auditThrottle caps the number of entries recorded about repeatable events anyone can cause, such as failed sign-ins,
// both per requester IP and in total, over a window (see util.Throttle). An entry beyond either cap is only counted.
// The counts are recorded as one summary entry per action and outcome every summary interval, which runs on a clock of
// its own: it has nothing to do with when a window starts or ends. This keeps a flood of such requests from growing the
// audit log without limit.
//
// The IP is the one the request carries, which can come from a header a client can forge, so the per-IP cap is only
// good at keeping a single noisy client from using up the budget; it's the total cap that bounds the growth. Like any
// util.Throttle, it's per process: with n instances, the effective caps are n times the ones below
type auditThrottle struct {
	thr      *util.Throttle[string, auditThrottleTag] // Throttle counting the entries per IP
	sumFunc  func(*auditSummary)                      // Function writing a summary to the audit log
	maxPerIP int                                      // Maximum number of entries per IP in a window
	maxTotal int                                      // Maximum number of entries in a window
	quit     chan struct{}                            // Closed to stop the routine writing the summaries
	wg       sync.WaitGroup                           // Wait group for the routine writing the summaries
}

const (
	auditThrottleWindow          = 15 * time.Minute // Window over which the caps on throttled audit entries apply
	auditThrottleSummaryInterval = 15 * time.Minute // Interval at which the entries held back are summarised
	auditThrottleMaxPerIP        = 10               // Maximum number of throttled audit entries per requester IP in a window
	auditThrottleMaxTotal        = 100              // Maximum number of throttled audit entries in a window
)

// auditThrottleTag identifies the entries held back that are summarised together
type auditThrottleTag struct {
	action     string            // Action the entries are about
	objectType string            // Type of the object the entries are about
	outcome    intf.AuditOutcome // Outcome of the entries
}

// auditSummary is an event summarising entries held back by the throttle, along with their outcome
type auditSummary struct {
	Event   *AuditEvent       // Event summarising the entries
	Outcome intf.AuditOutcome // Outcome of the entries
}

// newAuditThrottle returns a new auditThrottle with the standard caps
func newAuditThrottle(recordSummary func(*auditSummary)) *auditThrottle {
	return &auditThrottle{
		thr:      util.NewThrottle[string, auditThrottleTag](auditThrottleWindow),
		sumFunc:  recordSummary,
		maxPerIP: auditThrottleMaxPerIP,
		maxTotal: auditThrottleMaxTotal,
	}
}

// allow registers an entry about the given event with the given outcome, requested from the given IP, and returns
// whether it may be recorded
func (t *auditThrottle) allow(ip string, e *AuditEvent, outcome intf.AuditOutcome) bool {
	return t.thr.Allow(ip, auditThrottleTag{e.Action, e.ObjectType, outcome}, t.maxPerIP, t.maxTotal, time.Now().UTC())
}

// rollover takes the tally of the entries held back since the previous rollover, starting a new one at the given time,
// and returns the summaries of it, ordered by action, object type, and outcome
func (t *auditThrottle) rollover(now time.Time) []*auditSummary {
	since, held := t.thr.TakeHeld(now)
	var res []*auditSummary
	for tag, count := range held {
		res = append(res, &auditSummary{
			Event: &AuditEvent{
				Action:     tag.action,
				ObjectType: tag.objectType,
				MsgID:      auditMsgID(tag.action) + "Summary",
				Details:    data.AuditDetails{"count": count, "since": since},
			},
			Outcome: tag.outcome,
		})
	}
	slices.SortFunc(res, func(a, b *auditSummary) int {
		return cmp.Or(
			strings.Compare(a.Event.Action, b.Event.Action),
			strings.Compare(a.Event.ObjectType, b.Event.ObjectType),
			strings.Compare(string(a.Outcome), string(b.Outcome)))
	})
	return res
}

// reset discards all accumulated counters without summarising them
func (t *auditThrottle) reset() {
	t.thr.Reset(time.Now().UTC())
}

// run starts a routine summarising the entries held back every auditThrottleSummaryInterval and passing the summaries
// to the record function, which it also does on shutdown for those held back since the last summary
func (t *auditThrottle) run() {
	t.reset()
	t.quit = make(chan struct{})
	t.wg.Go(func() {
		tk := time.NewTicker(auditThrottleSummaryInterval)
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

// summarise passes the summaries of the entries held back so far to the record function
func (t *auditThrottle) summarise() {
	for _, sum := range t.rollover(time.Now().UTC()) {
		t.sumFunc(sum)
	}
}

// shutdown stops the routine started by run(), once it has summarised the entries held back since the last summary.
// Does nothing if it isn't running
func (t *auditThrottle) shutdown() {
	if t.quit != nil {
		close(t.quit)
		t.wg.Wait()
		t.quit = nil
	}
}
