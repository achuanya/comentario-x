package svc

import (
	"bytes"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// testWebhookSecret is a fixed signing secret used throughout the webhook tests
const testWebhookSecret = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"

func TestWebhookCheckAddress(t *testing.T) {
	tests := []struct {
		ip          string
		wantBlocked bool
	}{
		// Loopback
		{"127.0.0.1", true},
		{"127.255.255.254", true},
		{"::1", true},
		{"::ffff:127.0.0.1", true},
		// Unspecified
		{"0.0.0.0", true},
		{"::", true},
		// RFC 1918
		{"10.0.0.1", true},
		{"172.16.0.1", true},
		{"172.31.255.255", true},
		{"192.168.1.1", true},
		{"::ffff:192.168.1.1", true},
		// IPv6 unique local
		{"fc00::1", true},
		{"fd12:3456:789a::1", true},
		// Link-local
		{"169.254.169.254", true},
		{"fe80::1", true},
		{"::ffff:169.254.169.254", true},
		// Multicast
		{"224.0.0.1", true},
		{"239.255.255.250", true},
		{"ff02::1", true},
		{"ff01::1", true},
		// CGNAT (RFC 6598)
		{"100.64.0.1", true},
		{"100.127.255.255", true},
		{"::ffff:100.64.0.1", true},
		// Public addresses, which are the whole point of the feature
		{"1.1.1.1", false},
		{"8.8.8.8", false},
		{"93.184.216.34", false},
		{"100.63.255.255", false}, // Just below the CGNAT range
		{"100.128.0.0", false},    // Just above the CGNAT range
		{"172.15.255.255", false}, // Just below the 172.16/12 range
		{"172.32.0.0", false},     // Just above the 172.16/12 range
		{"2606:4700:4700::1111", false},
	}
	for _, tt := range tests {
		t.Run(tt.ip, func(t *testing.T) {
			ip := net.ParseIP(tt.ip)
			if ip == nil {
				t.Fatalf("failed to parse IP %q", tt.ip)
			}
			if blocked := webhookCheckAddress(ip) != ""; blocked != tt.wantBlocked {
				t.Errorf("webhookCheckAddress(%s) blocked = %v, want %v", tt.ip, blocked, tt.wantBlocked)
			}
		})
	}
}

func TestWebhookCheckAddress_allowPrivateTargets(t *testing.T) {
	// A self-hoster wiring Comentario to an internal service on the same network can switch the guard off
	orig := config.ServerConfig.Webhooks.AllowPrivateTargets
	defer func() { config.ServerConfig.Webhooks.AllowPrivateTargets = orig }()
	config.ServerConfig.Webhooks.AllowPrivateTargets = true

	for _, s := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "::1"} {
		if r := webhookCheckAddress(net.ParseIP(s)); r != "" {
			t.Errorf("webhookCheckAddress(%s) = %q, want it allowed", s, r)
		}
	}
}

func TestWebhookRetryDelay(t *testing.T) {
	orig := config.ServerConfig.Webhooks.MaxAttempts
	defer func() { config.ServerConfig.Webhooks.MaxAttempts = orig }()
	config.ServerConfig.Webhooks.MaxAttempts = 5

	tests := []struct {
		name    string
		attempt int
		want    time.Duration
	}{
		{"after the 1st attempt", 1, 30 * time.Second},
		{"after the 2nd attempt", 2, 2 * time.Minute},
		{"after the 3rd attempt", 3, 10 * time.Minute},
		{"after the 4th attempt", 4, 45 * time.Minute},
		{"attempts exhausted", 5, 0},
		{"beyond exhaustion", 6, 0},
		{"nonsensical attempt number", 0, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			// Run it a number of times, since the delay is jittered
			for i := 0; i < 100; i++ {
				got := webhookRetryDelay(tt.attempt)
				if tt.want == 0 {
					if got != 0 {
						t.Fatalf("webhookRetryDelay(%d) = %s, want 0", tt.attempt, got)
					}
					continue
				}

				// The jitter must stay within ±20% of the nominal delay
				lo := tt.want - tt.want*webhookRetryJitterPct/100
				hi := tt.want + tt.want*webhookRetryJitterPct/100
				if got < lo || got > hi {
					t.Fatalf("webhookRetryDelay(%d) = %s, want within [%s, %s]", tt.attempt, got, lo, hi)
				}
			}
		})
	}
}

func TestWebhookRetryDelay_maxAttempts(t *testing.T) {
	// Lowering the attempt ceiling must cut the schedule short
	orig := config.ServerConfig.Webhooks.MaxAttempts
	defer func() { config.ServerConfig.Webhooks.MaxAttempts = orig }()
	config.ServerConfig.Webhooks.MaxAttempts = 2

	if d := webhookRetryDelay(1); d == 0 {
		t.Error("webhookRetryDelay(1) = 0, want a delay")
	}
	if d := webhookRetryDelay(2); d != 0 {
		t.Errorf("webhookRetryDelay(2) = %s, want 0", d)
	}
}

func TestWebhookParseRetryAfter(t *testing.T) {
	tests := []struct {
		name  string
		value string
		want  time.Duration
	}{
		{"empty", "", 0},
		{"seconds", "120", 2 * time.Minute},
		{"seconds, padded", "  120  ", 2 * time.Minute},
		{"zero", "0", 0},
		{"negative", "-5", 0},
		{"garbage", "soonish", 0},
		{"capped", "86400", webhookMaxRetryAfter},
		{"exactly at the cap", "1800", webhookMaxRetryAfter},
		{"date in the past", "Wed, 21 Oct 2015 07:28:00 GMT", 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := webhookParseRetryAfter(tt.value); got != tt.want {
				t.Errorf("webhookParseRetryAfter(%q) = %s, want %s", tt.value, got, tt.want)
			}
		})
	}
}

func TestWebhookParseRetryAfter_date(t *testing.T) {
	// An HTTP date is turned into the delay it implies, and is capped just like a number of seconds
	v := time.Now().UTC().Add(time.Minute).Format(http.TimeFormat)
	if got := webhookParseRetryAfter(v); got <= 0 || got > time.Minute {
		t.Errorf("webhookParseRetryAfter(%q) = %s, want a delay of up to a minute", v, got)
	}

	v = time.Now().UTC().Add(24 * time.Hour).Format(http.TimeFormat)
	if got := webhookParseRetryAfter(v); got != webhookMaxRetryAfter {
		t.Errorf("webhookParseRetryAfter(%q) = %s, want %s", v, got, webhookMaxRetryAfter)
	}
}

// withTestWebhookConfig applies a webhook configuration suitable for talking to a local test server, and restores the
// previous one afterwards
func withTestWebhookConfig(t *testing.T) {
	orig := config.ServerConfig.Webhooks
	t.Cleanup(func() { config.ServerConfig.Webhooks = orig })
	config.ServerConfig.Webhooks.Timeout = 5 * time.Second
	config.ServerConfig.Webhooks.MaxAttempts = 5
	// A test server listens on the loopback interface, which the guard blocks by default
	config.ServerConfig.Webhooks.AllowPrivateTargets = true
}

func TestWebhookDispatcher_Attempt_deliveryContract(t *testing.T) {
	withTestWebhookConfig(t)

	eventID, deliveryID := uuid.New(), uuid.New()
	payload := []byte(`{"specVersion":"1.0","text":"Привет"}`)
	var got *http.Request
	var gotBody []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		gotBody, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	wh := &data.DomainWebhook{ID: uuid.New(), URL: srv.URL, Secret: testWebhookSecret}
	res := newWebhookDispatcher().Attempt(wh, data.WebhookEventCommentCreated, eventID, deliveryID, 3, payload)

	if !res.Success || res.StatusCode != http.StatusNoContent {
		t.Fatalf("Attempt() = %+v, want a success", res)
	}
	if got == nil {
		t.Fatal("the endpoint received no request")
	}
	if got.Method != http.MethodPost {
		t.Errorf("method = %s, want POST", got.Method)
	}
	if !bytes.Equal(gotBody, payload) {
		t.Errorf("body = %q, want %q", gotBody, payload)
	}
	for hdr, want := range map[string]string{
		"Content-Type":          "application/json; charset=utf-8",
		"X-Comentario-Event":    string(data.WebhookEventCommentCreated),
		"X-Comentario-Delivery": deliveryID.String(),
		"X-Comentario-Event-Id": eventID.String(),
		"X-Comentario-Attempt":  "3",
	} {
		if v := got.Header.Get(hdr); v != want {
			t.Errorf("header %s = %q, want %q", hdr, v, want)
		}
	}
	if ua := got.Header.Get("User-Agent"); !strings.HasPrefix(ua, util.ApplicationName+"/") {
		t.Errorf("User-Agent = %q, want it to start with %q", ua, util.ApplicationName+"/")
	}

	// The signature must verify against the timestamp the endpoint was given, and the body as it arrived
	ts, err := strconv.ParseInt(got.Header.Get("X-Comentario-Timestamp"), 10, 64)
	if err != nil {
		t.Fatalf("X-Comentario-Timestamp = %q, want Unix seconds", got.Header.Get("X-Comentario-Timestamp"))
	}
	want, _ := wh.Sign(ts, gotBody)
	if sig := got.Header.Get("X-Comentario-Signature"); sig != want {
		t.Errorf("X-Comentario-Signature = %q, want %q", sig, want)
	}
}

func TestWebhookDispatcher_Attempt_outcomes(t *testing.T) {
	withTestWebhookConfig(t)

	tests := []struct {
		name                string
		status              int
		retryAfter          string
		wantSuccess         bool
		wantRetryable       bool
		wantRetryAfterDelay time.Duration
	}{
		{"200 OK", http.StatusOK, "", true, false, 0},
		{"201 Created", http.StatusCreated, "", true, false, 0},
		{"204 No Content", http.StatusNoContent, "", true, false, 0},
		{"301 Moved Permanently", http.StatusMovedPermanently, "", false, false, 0},
		{"302 Found", http.StatusFound, "", false, false, 0},
		{"400 Bad Request", http.StatusBadRequest, "", false, false, 0},
		{"401 Unauthorized", http.StatusUnauthorized, "", false, false, 0},
		{"404 Not Found", http.StatusNotFound, "", false, false, 0},
		{"408 Request Timeout", http.StatusRequestTimeout, "", false, true, 0},
		{"429 Too Many Requests", http.StatusTooManyRequests, "", false, true, 0},
		{"429 with Retry-After", http.StatusTooManyRequests, "60", false, true, time.Minute},
		{"500 Internal Server Error", http.StatusInternalServerError, "", false, true, 0},
		{"502 Bad Gateway", http.StatusBadGateway, "", false, true, 0},
		{"503 Service Unavailable", http.StatusServiceUnavailable, "", false, true, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if tt.retryAfter != "" {
					w.Header().Set("Retry-After", tt.retryAfter)
				}
				if tt.status >= 300 && tt.status < 400 {
					w.Header().Set("Location", "http://169.254.169.254/latest/meta-data/")
				}
				w.WriteHeader(tt.status)
			}))
			defer srv.Close()

			wh := &data.DomainWebhook{ID: uuid.New(), URL: srv.URL, Secret: testWebhookSecret}
			res := newWebhookDispatcher().Attempt(wh, data.WebhookEventPing, uuid.New(), uuid.New(), 1, []byte("{}"))

			if res.Success != tt.wantSuccess {
				t.Errorf("Success = %v, want %v", res.Success, tt.wantSuccess)
			}
			if res.Retryable != tt.wantRetryable {
				t.Errorf("Retryable = %v, want %v", res.Retryable, tt.wantRetryable)
			}
			if res.RetryAfter != tt.wantRetryAfterDelay {
				t.Errorf("RetryAfter = %s, want %s", res.RetryAfter, tt.wantRetryAfterDelay)
			}
			if res.StatusCode != tt.status {
				t.Errorf("StatusCode = %d, want %d", res.StatusCode, tt.status)
			}
			if res.Dropped {
				t.Error("Dropped = true, want false")
			}
			if !tt.wantSuccess && res.Error == "" {
				t.Error("Error is empty, want a description of the failure")
			}
		})
	}
}

func TestWebhookDispatcher_Attempt_noRedirects(t *testing.T) {
	withTestWebhookConfig(t)

	// Following a redirect would reintroduce every bypass the dial-time check exists to close
	var hits int
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/elsewhere", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	wh := &data.DomainWebhook{ID: uuid.New(), URL: srv.URL, Secret: testWebhookSecret}
	res := newWebhookDispatcher().Attempt(wh, data.WebhookEventPing, uuid.New(), uuid.New(), 1, []byte("{}"))
	if res.Success || res.Retryable || res.StatusCode != http.StatusFound {
		t.Errorf("Attempt() = %+v, want a non-retryable failure with status 302", res)
	}
	if hits != 1 {
		t.Errorf("the endpoint was hit %d times, want 1 (the redirect must not be followed)", hits)
	}
}

func TestWebhookDispatcher_Attempt_capsResponseBody(t *testing.T) {
	withTestWebhookConfig(t)

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write(bytes.Repeat([]byte("x"), 100*1024))
	}))
	defer srv.Close()

	wh := &data.DomainWebhook{ID: uuid.New(), URL: srv.URL, Secret: testWebhookSecret}
	res := newWebhookDispatcher().Attempt(wh, data.WebhookEventPing, uuid.New(), uuid.New(), 1, []byte("{}"))
	if l := len(res.Body); l != data.MaxWebhookRespBodyLen {
		t.Errorf("len(Body) = %d, want %d", l, data.MaxWebhookRespBodyLen)
	}
}

func TestWebhookDispatcher_Attempt_blockedTarget(t *testing.T) {
	orig := config.ServerConfig.Webhooks
	t.Cleanup(func() { config.ServerConfig.Webhooks = orig })
	config.ServerConfig.Webhooks.Timeout = 5 * time.Second
	config.ServerConfig.Webhooks.AllowPrivateTargets = false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		t.Error("the endpoint was reached, want the connection blocked")
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	wh := &data.DomainWebhook{ID: uuid.New(), URL: srv.URL, Secret: testWebhookSecret}
	res := newWebhookDispatcher().Attempt(wh, data.WebhookEventPing, uuid.New(), uuid.New(), 1, []byte("{}"))
	if !res.Dropped || res.Success || res.Retryable {
		t.Errorf("Attempt() = %+v, want a dropped delivery", res)
	}
	if !strings.Contains(res.Error, "loopback") {
		t.Errorf("Error = %q, want it to name the reason", res.Error)
	}
}

func TestWebhookDispatcher_Attempt_badSecret(t *testing.T) {
	withTestWebhookConfig(t)
	wh := &data.DomainWebhook{ID: uuid.New(), URL: "https://example.com/hook", Secret: "not hex"}
	res := newWebhookDispatcher().Attempt(wh, data.WebhookEventPing, uuid.New(), uuid.New(), 1, []byte("{}"))
	if !res.Dropped || res.Error == "" {
		t.Errorf("Attempt() = %+v, want a dropped delivery", res)
	}
}

func TestWebhookAttemptResult_ElapsedMillis(t *testing.T) {
	tests := []struct {
		name    string
		elapsed time.Duration
		want    int64
	}{
		{"no request made           ", 0, 0},
		{"negative duration         ", -time.Second, 0},
		{"sub-millisecond round-trip", 400 * time.Microsecond, 1},
		{"a hair under 1 ms         ", 999 * time.Microsecond, 1},
		{"exactly 1 ms              ", time.Millisecond, 1},
		{"truncated to whole ms     ", 42500 * time.Microsecond, 42},
		{"seconds                   ", 3 * time.Second, 3000},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &WebhookAttemptResult{Elapsed: tt.elapsed}
			if got := r.ElapsedMillis(); got != tt.want {
				t.Errorf("ElapsedMillis() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestWebhookRateLimiter_allow(t *testing.T) {
	domain1, domain2 := uuid.New(), uuid.New()
	t0 := time.Date(2026, 8, 28, 12, 0, 0, 0, time.UTC)

	var l webhookRateLimiter

	// The limit is per domain: exhausting it on one leaves the other one alone
	for i := range 3 {
		if !l.allow(domain1, 3, t0) {
			t.Errorf("allow() = false for delivery %d, want true", i+1)
		}
	}
	if l.allow(domain1, 3, t0) {
		t.Error("allow() = true past the limit, want false")
	}
	if !l.allow(domain2, 3, t0) {
		t.Error("allow() = false on another domain, want true")
	}

	// A rejected delivery doesn't count, so the domain isn't punished for having tried
	if l.allow(domain1, 3, t0.Add(30*time.Second)) {
		t.Error("allow() = true within the same window, want false")
	}

	// The window is a minute long
	if !l.allow(domain1, 3, t0.Add(time.Minute)) {
		t.Error("allow() = false in the next window, want true")
	}

	// A non-positive limit switches the limiting off
	for range 100 {
		if !l.allow(domain1, 0, t0) {
			t.Error("allow() = false with the limit switched off, want true")
		}
	}
}

func TestWebhookRateLimiter_prune(t *testing.T) {
	domain1, domain2 := uuid.New(), uuid.New()
	t0 := time.Date(2026, 8, 28, 12, 0, 0, 0, time.UTC)

	var l webhookRateLimiter
	l.allow(domain1, 10, t0)
	l.allow(domain2, 10, t0.Add(50*time.Second))

	// Only the window that has run out is dropped
	l.prune(t0.Add(70 * time.Second))
	if _, ok := l.windows[domain1]; ok {
		t.Error("prune() kept an expired window")
	}
	if _, ok := l.windows[domain2]; !ok {
		t.Error("prune() dropped a current window")
	}

	// Pruning doesn't reset the counter of a window that's still current
	if l.windows[domain2].count != 1 {
		t.Errorf("prune() changed the count to %d, want 1", l.windows[domain2].count)
	}
}
