package svc

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/doug-martin/goqu/v9/exp"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// cgnatPrefix is the RFC 6598 shared address space, which net.IP has no predicate for
var cgnatPrefix = net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}

// errWebhookTargetBlocked is returned by the guarded dialer when the target address is out of bounds
type errWebhookTargetBlocked struct {
	reason string
}

func (e *errWebhookTargetBlocked) Error() string {
	return "webhook target blocked: " + e.reason
}

// webhookCheckAddress verifies that the given resolved address may be connected to, returning a description of the
// reason if it may not. This is the actual SSRF control: it sees the IP the connection is being made to, which is the
// only thing that can't be swapped out from under us by re-pointing a DNS record
func webhookCheckAddress(ip net.IP) string {
	// Allow anything if the operator says so, e.g. because Comentario talks to an internal service on the same network
	if config.ServerConfig.Webhooks.AllowPrivateTargets {
		return ""
	}

	// Normalise IPv4-mapped IPv6 addresses (::ffff:127.0.0.1 and friends) down to their IPv4 form, otherwise the
	// predicates below would happily pass them through
	if v4 := ip.To4(); v4 != nil {
		ip = v4
	}

	switch {
	case ip.IsUnspecified():
		return "unspecified address"
	case ip.IsLoopback():
		return "loopback address"
	case ip.IsPrivate():
		return "private address"
	case ip.IsLinkLocalUnicast(), ip.IsLinkLocalMulticast():
		return "link-local address"
	case ip.IsInterfaceLocalMulticast(), ip.IsMulticast():
		return "multicast address"
	case cgnatPrefix.Contains(ip):
		return "shared address space (CGNAT)"
	}
	return ""
}

//----------------------------------------------------------------------------------------------------------------------

// webhookRateLimiter caps the number of deliveries made on behalf of a single domain, over a fixed one-minute window.
// It's deliberately per-process: making it global would need a shared counter, so with n instances the effective limit
// is n times the configured one, which is what the documentation says
type webhookRateLimiter struct {
	mu      sync.Mutex
	windows map[uuid.UUID]*webhookRateWindow // Current window per domain
}

// webhookRateWindow is the delivery count accumulated for one domain since the window's start
type webhookRateWindow struct {
	start time.Time // When the window started
	count int       // Number of deliveries counted in the window
}

// allow registers a delivery for the given domain and returns whether it may go ahead. A non-positive max switches the
// limit off
func (l *webhookRateLimiter) allow(domainID uuid.UUID, max int, now time.Time) bool {
	if max <= 0 {
		return true
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	if l.windows == nil {
		l.windows = map[uuid.UUID]*webhookRateWindow{}
	}

	// Start a new window if there's none yet, or the current one has run out
	w, ok := l.windows[domainID]
	if !ok || now.Sub(w.start) >= time.Minute {
		w = &webhookRateWindow{start: now}
		l.windows[domainID] = w
	}

	// Count the delivery only while there's room for it, so that a domain hammering the limit can't keep the counter
	// permanently above it
	if w.count >= max {
		return false
	}
	w.count++
	return true
}

// reset discards all accumulated counters
func (l *webhookRateLimiter) reset() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.windows = nil
}

// prune drops the windows that have run out, keeping the map from growing with every domain ever delivered for
func (l *webhookRateLimiter) prune(now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for id, w := range l.windows {
		if now.Sub(w.start) >= time.Minute {
			delete(l.windows, id)
		}
	}
}

//----------------------------------------------------------------------------------------------------------------------

// webhookRetryDelay returns the delay preceding the attempt that follows the given 1-based attempt number, or 0 if no
// further attempt is due. A ±20% jitter keeps a shared consumer coming back online from receiving a synchronised burst
// of retries from every domain at once
func webhookRetryDelay(attempt int) time.Duration {
	// The attempt is 1-based, and the delay following it is the one at index attempt-1
	i := attempt - 1
	if i < 0 || i >= len(webhookRetryDelays) || attempt >= config.ServerConfig.Webhooks.MaxAttempts {
		return 0
	}

	// Apply the jitter
	d := webhookRetryDelays[i]
	jitter := int64(d) * webhookRetryJitterPct / 100
	return time.Duration(int64(d) - jitter + rand.Int63n(2*jitter+1))
}

//----------------------------------------------------------------------------------------------------------------------

// newWebhookDispatcher creates a new webhookDispatcher instance. It's called before the configuration is parsed, so it
// must not touch it
func newWebhookDispatcher() *webhookDispatcher {
	return &webhookDispatcher{
		nudge: make(chan bool, 1),
		quit:  make(chan bool),
	}
}

// webhookDispatcher is a blueprint WebhookDispatcher implementation
type webhookDispatcher struct {
	active     bool                  // Whether the dispatcher has been started
	db         *persistence.Database // Connected database instance
	nudge      chan bool             // Channel for waking the dispatcher up
	quit       chan bool             // Channel for shutting the dispatcher down
	wg         sync.WaitGroup        // Wait group for draining the deliveries in flight
	client     *http.Client          // Guarded HTTP client, lazily initialised
	clientOnce sync.Once             // Guard for initialising client
	rateLim    webhookRateLimiter    // Per-domain delivery rate limiter
}

func (d *webhookDispatcher) Active() bool {
	return d.active
}

func (d *webhookDispatcher) Attempt(w *data.DomainWebhook, eventType data.WebhookEventType, eventID, deliveryID uuid.UUID, attempt int, payload []byte) *WebhookAttemptResult {
	logger.Debugf("webhookDispatcher.Attempt(%s, %q, %s, %s, %d, [%d bytes])", w, eventType, &eventID, &deliveryID, attempt, len(payload))

	// Sign the payload. The timestamp is part of the signed string, which is what makes a captured delivery useless for
	// a later replay
	ts := time.Now().Unix()
	sig, err := w.Sign(ts, payload)
	if err != nil {
		return &WebhookAttemptResult{Dropped: true, Error: err.Error()}
	}

	// Prepare a request
	ctx, cancel := context.WithTimeout(context.Background(), config.ServerConfig.Webhooks.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.URL, bytes.NewReader(payload))
	if err != nil {
		return &WebhookAttemptResult{Dropped: true, Error: err.Error()}
	}
	req.Header.Set("Content-Type", "application/json; charset=utf-8")
	req.Header.Set("User-Agent", fmt.Sprintf("%s/%s", util.ApplicationName, Services.VersionService().CurrentVersion()))
	req.Header.Set("X-Comentario-Event", string(eventType))
	req.Header.Set("X-Comentario-Delivery", deliveryID.String())
	req.Header.Set("X-Comentario-Event-Id", eventID.String())
	req.Header.Set("X-Comentario-Attempt", strconv.Itoa(attempt))
	req.Header.Set("X-Comentario-Timestamp", strconv.FormatInt(ts, 10))
	req.Header.Set("X-Comentario-Signature", sig)

	// Fire it off
	start := time.Now()
	//goland:noinspection GoResourceLeak
	resp, err := d.httpClient().Do(req)
	elapsed := time.Since(start)

	// No response received
	if err != nil {
		// A target blocked by the guard is never going to become legal by itself, so it isn't retried
		var blocked *errWebhookTargetBlocked
		if errors.As(err, &blocked) {
			return &WebhookAttemptResult{Dropped: true, Elapsed: elapsed, Error: blocked.Error()}
		}

		// Timeouts, DNS, TLS and connection failures are all worth another go
		return &WebhookAttemptResult{Retryable: true, Elapsed: elapsed, Error: err.Error()}
	}
	defer util.LogError(resp.Body.Close, "webhookDispatcher.Attempt/Body.Close")

	// Read the response body up to the cap and discard the rest, so that a chatty endpoint can't hold a worker
	var body string
	if b, err := io.ReadAll(io.LimitReader(resp.Body, data.MaxWebhookRespBodyLen)); err == nil {
		body = strings.ToValidUTF8(string(b), "")
	}

	res := &WebhookAttemptResult{StatusCode: resp.StatusCode, Elapsed: elapsed, Body: body}
	switch {
	// The endpoint accepted the delivery
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		res.Success = true

	// Redirects aren't followed, because doing so would reintroduce every bypass the dial-time check exists to close
	case resp.StatusCode >= 300 && resp.StatusCode < 400:
		res.Error = fmt.Sprintf("endpoint responded with a redirect (%d), which is not followed", resp.StatusCode)

	// The endpoint is asking for a pause
	case resp.StatusCode == http.StatusRequestTimeout, resp.StatusCode == http.StatusTooManyRequests:
		res.Retryable = true
		res.RetryAfter = webhookParseRetryAfter(resp.Header.Get("Retry-After"))
		res.Error = fmt.Sprintf("endpoint responded with %d", resp.StatusCode)

	// Any other client error means the request itself is wrong, and retrying won't fix that
	case resp.StatusCode >= 400 && resp.StatusCode < 500:
		res.Error = fmt.Sprintf("endpoint responded with %d", resp.StatusCode)

	// A server error is the consumer's problem, and it may well be over by the next attempt
	default:
		res.Retryable = true
		res.Error = fmt.Sprintf("endpoint responded with %d", resp.StatusCode)
	}
	return res
}

func (d *webhookDispatcher) Nudge() {
	// Ping the dispatcher, non-blocking
	select {
	case d.nudge <- true:
	default:
	}
}

func (d *webhookDispatcher) ResetRateLimits() {
	d.rateLim.reset()
}

func (d *webhookDispatcher) Run(db *persistence.Database) error {
	logger.Debug("webhookDispatcher.Run()")
	d.db = db

	// Recreate the quit channel: the dispatcher can be restarted after a shutdown, and the previous channel is closed.
	// It's safe to reassign it here because Shutdown() has waited for the routine reading it to exit
	d.quit = make(chan bool)
	d.active = true
	d.wg.Add(1)
	go d.run()
	return nil
}

func (d *webhookDispatcher) Shutdown() {
	logger.Debug("webhookDispatcher.Shutdown()")
	if !d.active {
		return
	}
	d.active = false
	close(d.quit)

	// Wait for the deliveries in flight to finish. Anything that doesn't make it stays leased and is re-claimed once
	// the lease expires, by this instance or another one
	d.wg.Wait()
}

// claim atomically takes ownership of up to cnt due deliveries, marking them as being sent and extending a lease over
// them. It's the one place in the pipeline that has to be concurrency-safe, and it is: the UPDATE is atomic, so two
// dispatchers sharing a database each get a disjoint batch
func (d *webhookDispatcher) claim(cnt int) ([]*data.WebhookDelivery, error) {
	now := time.Now().UTC()

	// A delivery is due when its next attempt time has come, or when the instance that claimed it died mid-flight and
	// its lease has run out
	due := goqu.Or(
		goqu.And(
			goqu.C("status").Eq(string(data.WebhookDeliveryPending)),
			goqu.C("ts_next_attempt").Lte(now),
		),
		goqu.And(
			goqu.C("status").Eq(string(data.WebhookDeliverySending)),
			goqu.C("lease_until").Lt(now),
		),
	)

	// Pick the IDs of the deliveries to claim
	sub := d.db.From("cm_webhook_deliveries").
		Select("id").
		Where(due).
		Order(goqu.I("ts_next_attempt").Asc()).
		Limit(uint(cnt))
	if d.db.SupportsSkipLocked() {
		sub = sub.ForUpdate(exp.SkipLocked)
	}

	// Claim them. The due condition is repeated in the outer statement so that a row another dispatcher has claimed in
	// the meantime is skipped rather than claimed twice
	var ds []*data.WebhookDelivery
	err := d.db.Update("cm_webhook_deliveries").
		Set(goqu.Record{
			"status":          string(data.WebhookDeliverySending),
			"attempts":        goqu.L(`"attempts" + 1`),
			"ts_last_attempt": now,
			"lease_until":     now.Add(webhookLeaseDuration),
		}).
		Where(goqu.C("id").In(sub), due).
		Returning(goqu.Star()).
		Executor().
		ScanStructs(&ds)
	if err != nil {
		return nil, translateDBErrors("webhookDispatcher.claim/ScanStructs", err)
	}
	return ds, nil
}

// deliver makes one attempt at the given claimed delivery and records its outcome
func (d *webhookDispatcher) deliver(dl *data.WebhookDelivery) {
	// Fetch the webhook the delivery is for
	w, err := Services.WebhookService(nil).FindByID(&dl.WebhookID)
	if err != nil {
		// The webhook is gone (or unreadable): the delivery has nowhere to go
		logger.Errorf("webhookDispatcher.deliver: failed to fetch webhook %s: %v", &dl.WebhookID, err)
		d.finalise(dl, &WebhookAttemptResult{Dropped: true, Error: "webhook not found"}, false)
		return
	}

	// A webhook that's been switched off in the meantime doesn't receive the backlog. That's the owner's decision
	// rather than a fault of the endpoint, so it leaves the health counters alone
	if !w.IsEnabled {
		d.finalise(dl, &WebhookAttemptResult{Dropped: true, Error: "webhook is disabled"}, false)
		return
	}

	// Enforce the per-domain delivery rate limit. A delivery dropped here is our own doing rather than the endpoint's
	// fault, so it, too, leaves the health counters alone
	if maxPerMin := config.ServerConfig.Webhooks.MaxPerMinute; !d.rateLim.allow(w.DomainID, maxPerMin, time.Now()) {
		logger.Warningf("webhookDispatcher.deliver: rate limit of %d/min reached on domain %s, dropping %s", maxPerMin, &w.DomainID, dl)
		d.finalise(
			dl,
			&WebhookAttemptResult{
				Dropped: true,
				Error:   fmt.Sprintf("delivery rate limit of %d per minute reached for this domain", maxPerMin),
			},
			false)
		return
	}

	// Make an attempt and record what came of it
	d.finalise(dl, d.Attempt(w, dl.EventType, dl.EventID, dl.ID, dl.Attempts, []byte(dl.Payload)), true)
}

// finalise writes the outcome of an attempt back to the delivery and, if updateHealth is set, to the webhook's health
// counters
func (d *webhookDispatcher) finalise(dl *data.WebhookDelivery, res *WebhookAttemptResult, updateHealth bool) {
	now := time.Now().UTC()
	rec := goqu.Record{
		"ts_last_attempt": now,
		"lease_until":     nil,
		"error_text":      util.TruncateStr(res.Error, data.MaxWebhookErrorLength),
		"response_body":   util.TruncateStr(res.Body, data.MaxWebhookRespBodyLen),
		"response_code":   sql.NullInt32{Int32: int32(res.StatusCode), Valid: res.StatusCode > 0},
		"response_ms":     sql.NullInt32{Int32: int32(res.ElapsedMillis()), Valid: true},
	}

	// Work out the new status and, if the delivery is to be retried, when
	var delay time.Duration
	switch {
	case res.Success:
		rec["status"] = string(data.WebhookDeliverySuccess)
	case res.Dropped:
		rec["status"] = string(data.WebhookDeliveryDropped)
	case res.Retryable:
		// The endpoint's own Retry-After request takes precedence over the backoff schedule, but only within it: a
		// delivery is never kept around longer than the schedule allows
		if delay = webhookRetryDelay(dl.Attempts); delay > 0 && res.RetryAfter > delay {
			delay = res.RetryAfter
		}
	}
	if _, ok := rec["status"]; !ok {
		if delay > 0 {
			rec["status"] = string(data.WebhookDeliveryPending)
		} else {
			rec["status"] = string(data.WebhookDeliveryFailed)
		}
	}
	if delay > 0 {
		rec["ts_next_attempt"] = now.Add(delay)
	} else {
		rec["ts_next_attempt"] = nil
	}

	// Store the outcome
	if err := persistence.ExecOne(d.db.Update("cm_webhook_deliveries").Set(rec).Where(goqu.Ex{"id": &dl.ID})); err != nil {
		_ = translateDBErrors("webhookDispatcher.finalise/Update", err)
	}

	// A delivery that's going to be retried says nothing about the webhook's health yet
	if !updateHealth || rec["status"] == string(data.WebhookDeliveryPending) {
		return
	}

	// Update the webhook's health counters
	whRec := goqu.Record{}
	if res.Success {
		whRec["count_fail_streak"] = 0
		whRec["ts_fail_streak"] = nil
		whRec["ts_last_success"] = now
	} else {
		whRec["count_fail_streak"] = goqu.L(`"count_fail_streak" + 1`)
		// The streak keeps the moment it started, which is what the time-based auto-disable rule measures against
		whRec["ts_fail_streak"] = goqu.L(`coalesce("ts_fail_streak", ?)`, now)
		whRec["ts_last_failure"] = now
	}

	// Read the counters back, so that the auto-disable rules are evaluated against the values that were actually
	// stored rather than the ones this instance believes it stored
	var w data.DomainWebhook
	b, err := d.db.Update("cm_domain_webhooks").
		Set(whRec).
		Where(goqu.Ex{"id": &dl.WebhookID}).
		Returning(goqu.Star()).
		Executor().
		ScanStruct(&w)
	if err != nil {
		_ = translateDBErrors("webhookDispatcher.finalise/UpdateWebhook", err)
		return
	} else if !b {
		return
	}

	// Check whether the webhook has been failing for long enough to be switched off
	d.checkAutoDisable(&w, now)
}

// checkAutoDisable switches the given webhook off if its failure history has crossed either of the auto-disable
// thresholds, notifying the domain owners about it. Without this, one dead endpoint quietly generates retry traffic
// forever and the delivery table grows without bound
func (d *webhookDispatcher) checkAutoDisable(w *data.DomainWebhook, now time.Time) {
	// Verify the webhook is due to be disabled
	reason := w.DisableReason(now, config.ServerConfig.Webhooks.MaxFailStreak, config.ServerConfig.Webhooks.MaxFailDays)
	if reason == "" {
		return
	}
	logger.Infof("Disabling %s: %s", w, reason)

	// Switch the webhook off. The condition on is_enabled makes the update a no-op if another instance got there first,
	// which is what keeps the notification below from going out twice
	res, err := d.db.Update("cm_domain_webhooks").
		Set(goqu.Record{
			"is_enabled":      false,
			"ts_disabled":     now,
			"disabled_reason": util.TruncateStr(reason, data.MaxWebhookReasonLen),
		}).
		Where(goqu.Ex{"id": &w.ID, "is_enabled": true}).
		Executor().
		Exec()
	if err != nil {
		_ = translateDBErrors("webhookDispatcher.checkAutoDisable/Update", err)
		return
	} else if cnt, err := res.RowsAffected(); err != nil || cnt == 0 {
		return
	}

	// Let the domain owners know their integration has stopped working, in the background: an email server having a bad
	// day is no reason to hold a delivery worker
	w.IsEnabled = false
	w.DisabledTime = sql.NullTime{Time: now, Valid: true}
	w.DisabledReason = reason
	go notifyWebhookDisabled(w)
}

// httpClient returns the guarded HTTP client used for deliveries, initialising it on first use
func (d *webhookDispatcher) httpClient() *http.Client {
	d.clientOnce.Do(func() {
		dialer := &net.Dialer{
			Timeout:   config.ServerConfig.Webhooks.Timeout,
			KeepAlive: 30 * time.Second,
			// Control runs after the name resolution, with the address the connection is actually about to be made to
			Control: func(_, address string, _ syscall.RawConn) error {
				host, _, err := net.SplitHostPort(address)
				if err != nil {
					return &errWebhookTargetBlocked{reason: fmt.Sprintf("unparseable address %q", address)}
				}
				ip := net.ParseIP(host)
				if ip == nil {
					return &errWebhookTargetBlocked{reason: fmt.Sprintf("unparseable IP %q", host)}
				}
				if reason := webhookCheckAddress(ip); reason != "" {
					return &errWebhookTargetBlocked{reason: fmt.Sprintf("%s (%s)", reason, ip)}
				}
				return nil
			},
		}
		d.client = &http.Client{
			Timeout: config.ServerConfig.Webhooks.Timeout,
			// Never follow a redirect: it would let the endpoint hand us an address the dial-time check has already
			// rejected
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
			Transport: &http.Transport{
				DialContext:           dialer.DialContext,
				ForceAttemptHTTP2:     true,
				MaxIdleConnsPerHost:   2,
				IdleConnTimeout:       30 * time.Second,
				TLSHandshakeTimeout:   config.ServerConfig.Webhooks.Timeout,
				ExpectContinueTimeout: time.Second,
			},
		}
	})
	return d.client
}

// processBatch claims and processes a single batch of due deliveries, returning the number of deliveries processed
func (d *webhookDispatcher) processBatch() int {
	// Claim as many deliveries as there are workers to run them
	ds, err := d.claim(config.ServerConfig.Webhooks.Workers)
	if err != nil || len(ds) == 0 {
		return 0
	}

	// Deliver them concurrently, waiting for the whole batch to finish before claiming the next one
	var wg sync.WaitGroup
	for _, dl := range ds {
		wg.Go(func() { d.deliver(dl) })
	}
	wg.Wait()
	return len(ds)
}

// run is the main routine of the dispatcher
func (d *webhookDispatcher) run() {
	logger.Debug("Starting webhookDispatcher")
	defer d.wg.Done()

	t := time.NewTicker(config.ServerConfig.Webhooks.PollInterval)
	defer t.Stop()
	for {
		// Drain everything that's due. Also picks up work left behind by another instance, whose nudge never reaches us
		for d.processBatch() > 0 {
			// Bail out promptly if a shutdown is underway
			select {
			case <-d.quit:
				return
			default:
			}
		}

		// Wait for something to happen
		select {
		case <-d.quit:
			logger.Debug("webhookDispatcher: shutting down")
			return
		case <-d.nudge:
		case <-t.C:
			d.rateLim.prune(time.Now())
		}
	}
}

//----------------------------------------------------------------------------------------------------------------------

// webhookParseRetryAfter parses the value of a Retry-After header, which is either a number of seconds or an HTTP date,
// returning the delay it asks for, capped at webhookMaxRetryAfter. Returns 0 if the value is absent or unusable
func webhookParseRetryAfter(s string) time.Duration {
	s = strings.TrimSpace(s)
	if s == "" {
		return 0
	}

	// Try a number of seconds first
	var d time.Duration
	if i, err := strconv.Atoi(s); err == nil {
		d = time.Duration(i) * time.Second
	} else if t, err := http.ParseTime(s); err == nil {
		d = time.Until(t)
	} else {
		return 0
	}

	// Enforce the bounds
	if d <= 0 {
		return 0
	}
	return min(d, webhookMaxRetryAfter)
}
