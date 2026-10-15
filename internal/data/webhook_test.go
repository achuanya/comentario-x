package data

import (
	"database/sql"
	"encoding/json"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
)

// testWebhookSecret is a fixed signing secret the signature vectors below are computed with
const testWebhookSecret = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"

func TestDomainWebhook_Sign(t *testing.T) {
	tests := []struct {
		name string
		ts   int64
		body string
		want string
	}{
		{
			"JSON body",
			1735689600,
			`{"a":1}`,
			"sha256=36a1abf713ab0bcd84523da642c06bbbf9388ea226b77d6105731c1d3ba72234",
		},
		{
			"empty body",
			1,
			"",
			"sha256=42d9860e495a711e29f6ba82d562bc88f7d2fa938c6159584a9a72ff94a370da",
		},
		{
			"UTF-8 body",
			1735689600,
			`{"text":"Привет, мир! 🎉"}`,
			"sha256=76a77b0cde56e20de10a917f9a120ebc1223785dace64e835aef82f28f8303e8",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := &DomainWebhook{Secret: testWebhookSecret}
			got, err := w.Sign(tt.ts, []byte(tt.body))
			if err != nil {
				t.Errorf("Sign() error = %v", err)
			} else if got != tt.want {
				t.Errorf("Sign() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestDomainWebhook_Sign_timestampBound(t *testing.T) {
	// The timestamp is part of the signed string, which is what stops a captured payload from being replayed later:
	// the same body signed at a different moment must produce a different signature
	w := &DomainWebhook{Secret: testWebhookSecret}
	s1, _ := w.Sign(1735689600, []byte(`{"a":1}`))
	s2, _ := w.Sign(1735689601, []byte(`{"a":1}`))
	if s1 == s2 {
		t.Error("Sign() produced the same signature for two different timestamps")
	}
}

func TestDomainWebhook_Sign_badSecret(t *testing.T) {
	w := &DomainWebhook{Secret: "not hex"}
	if _, err := w.Sign(1, nil); err == nil {
		t.Error("Sign() succeeded on an invalid secret")
	}
}

func TestDomainWebhook_SecretNew(t *testing.T) {
	w := &DomainWebhook{}
	s, err := w.SecretNew()
	if err != nil {
		t.Fatalf("SecretNew() error = %v", err)
	}
	if l := len(s); l != WebhookSecretBytes*2 {
		t.Errorf("SecretNew() returned %d chars, want %d", l, WebhookSecretBytes*2)
	}
	if s != w.Secret {
		t.Error("SecretNew() didn't store the generated secret")
	}
	// A second call must produce a different secret
	if s2, _ := w.SecretNew(); s2 == s {
		t.Error("SecretNew() produced the same secret twice")
	}
}

func TestDomainWebhook_FromDTO(t *testing.T) {
	tests := []struct {
		name       string
		dto        *models.DomainWebhook
		wantURL    string
		wantName   string
		wantEvents []WebhookEventType
	}{
		{
			"trims and copies",
			&models.DomainWebhook{
				URL:       new(strfmt.URI("  https://example.com/hook  ")),
				Name:      "  My hook  ",
				IsEnabled: new(true),
				Events:    []models.WebhookEventType{"comment.created"},
			},
			"https://example.com/hook",
			"My hook",
			[]WebhookEventType{WebhookEventCommentCreated},
		},
		{
			"deduplicates subscriptions",
			&models.DomainWebhook{
				URL:       new(strfmt.URI("https://example.com/hook")),
				IsEnabled: new(true),
				Events:    []models.WebhookEventType{"comment.created", "comment.created"},
			},
			"https://example.com/hook",
			"",
			[]WebhookEventType{WebhookEventCommentCreated},
		},
		{
			"drops unknown and non-subscribable event types",
			&models.DomainWebhook{
				URL:       new(strfmt.URI("https://example.com/hook")),
				IsEnabled: new(true),
				Events:    []models.WebhookEventType{"ping", "comment.created", "comment.exploded"},
			},
			"https://example.com/hook",
			"",
			[]WebhookEventType{WebhookEventCommentCreated},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := &DomainWebhook{}
			w.FromDTO(tt.dto)
			if w.URL != tt.wantURL {
				t.Errorf("FromDTO() URL = %q, want %q", w.URL, tt.wantURL)
			}
			if w.Name != tt.wantName {
				t.Errorf("FromDTO() Name = %q, want %q", w.Name, tt.wantName)
			}
			if !reflect.DeepEqual(w.Events, tt.wantEvents) {
				t.Errorf("FromDTO() Events = %v, want %v", w.Events, tt.wantEvents)
			}
		})
	}
}

func TestDomainWebhook_FromDTO_keepsSecret(t *testing.T) {
	// The DTO carries no secret at all, and applying one must never clear the stored secret
	w := &DomainWebhook{Secret: testWebhookSecret}
	w.FromDTO(&models.DomainWebhook{
		URL:       new(strfmt.URI("https://example.com/hook")),
		IsEnabled: new(true),
		Events:    []models.WebhookEventType{"comment.created"},
	})
	if w.Secret != testWebhookSecret {
		t.Errorf("FromDTO() Secret = %q, want it unchanged", w.Secret)
	}
}

func TestDomainWebhook_ToDTO_noSecret(t *testing.T) {
	w := &DomainWebhook{ID: uuid.New(), DomainID: uuid.New(), Secret: testWebhookSecret, Events: []WebhookEventType{WebhookEventCommentCreated}}
	b, err := json.Marshal(w.ToDTO())
	if err != nil {
		t.Fatalf("Marshal() error = %v", err)
	}
	if s := string(b); strings.Contains(s, testWebhookSecret) || strings.Contains(s, "secret") {
		t.Errorf("ToDTO() leaked the secret: %s", s)
	}
	if !*w.ToDTO().HasSecret {
		t.Error("ToDTO() HasSecret = false, want true")
	}
}

// TestWebhookEventTypes_consistent guards the registry against the two mistakes copy-pasting an entry invites: a key
// that doesn't match the entry's own ID, and a description key left pointing at the event type it was copied from
func TestDomainWebhook_RedactedURL(t *testing.T) {
	for _, tt := range []struct {
		name, url, want string
	}{
		{"origin only      ", "https://example.com", "https://example.com"},
		{"root path        ", "https://example.com/", "https://example.com"},
		{"port             ", "http://example.com:8080/", "http://example.com:8080"},
		{"path             ", "https://hooks.slack.com/services/T0/B0/secret", "https://hooks.slack.com/…"},
		{"query            ", "https://example.com/?token=secret", "https://example.com/…"},
		{"fragment         ", "https://example.com#secret", "https://example.com/…"},
		{"credentials      ", "https://user:secret@example.com/", "https://example.com/…"},
		{"no scheme or host", "example.com/hook", "…"},
		{"unparseable      ", "https://exa mple.com:x/", "…"},
		{"empty            ", "", "…"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := (&DomainWebhook{URL: tt.url}).RedactedURL(); got != tt.want {
				t.Errorf("RedactedURL() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestDomainWebhook_DisplayName(t *testing.T) {
	for _, tt := range []struct {
		name, whName, url, want string
	}{
		{"named  ", "Slack", "https://hooks.slack.com/services/T0/B0/secret", "Slack"},
		{"unnamed", "", "https://hooks.slack.com/services/T0/B0/secret", "https://hooks.slack.com/…"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := (&DomainWebhook{Name: tt.whName, URL: tt.url}).DisplayName(); got != tt.want {
				t.Errorf("DisplayName() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestWebhookEventTypes_consistent(t *testing.T) {
	seenKeys := map[string]WebhookEventType{}
	for id, m := range WebhookEventTypes {
		if m.ID != id {
			t.Errorf("WebhookEventTypes[%q] has ID %q", id, m.ID)
		}
		if m.Section == "" {
			t.Errorf("WebhookEventTypes[%q] has no section", id)
		}
		if m.DescriptionKey == "" {
			t.Errorf("WebhookEventTypes[%q] has no description key", id)
		} else if other, ok := seenKeys[m.DescriptionKey]; ok {
			t.Errorf("WebhookEventTypes[%q] shares description key %q with %q", id, m.DescriptionKey, other)
		} else {
			seenKeys[m.DescriptionKey] = id
		}
	}
}

func TestSubscribableWebhookEventTypes(t *testing.T) {
	ms := SubscribableWebhookEventTypes()
	if len(ms) == 0 {
		t.Fatal("SubscribableWebhookEventTypes() returned nothing")
	}

	var ids []WebhookEventType
	for _, m := range ms {
		if !m.Subscribable {
			t.Errorf("SubscribableWebhookEventTypes() returned non-subscribable %q", m.ID)
		}
		if m.ID == WebhookEventPing {
			t.Error("SubscribableWebhookEventTypes() returned the ping event type")
		}
		ids = append(ids, m.ID)
	}

	// The ordering is part of the contract: the frontend renders the subscription checkboxes in the order it receives
	// them
	if !slices.IsSorted(ids) {
		t.Errorf("SubscribableWebhookEventTypes() returned %v, which isn't sorted by ID", ids)
	}

	// Every subscribable event type in the registry must be there
	want := 0
	for _, m := range WebhookEventTypes {
		if m.Subscribable {
			want++
		}
	}
	if len(ms) != want {
		t.Errorf("SubscribableWebhookEventTypes() returned %d entries, want %d", len(ms), want)
	}
}

// TestWebhookPayload_noPersonalData is a regression test against someone later serialising the DTOs directly: the
// author's IP and country, and the commenter's email address, must be absent from a rendered payload — not merely
// empty, absent
func TestWebhookPayload_noPersonalData(t *testing.T) {
	domain := &Domain{ID: uuid.New(), Host: "example.com", Name: "Example Blog", IsHTTPS: true}
	page := &DomainPage{ID: uuid.New(), DomainID: domain.ID, Path: "/blog/hello", Title: "Hello, world"}
	comment := &Comment{
		ID:            uuid.New(),
		PageID:        page.ID,
		Markdown:      "First!",
		HTML:          "<p>First!</p>",
		IsPending:     true,
		PendingReason: "Anonymous comment",
		CreatedTime:   time.Now().UTC(),
		AuthorName:    "Alice",
		AuthorIP:      "12.34.56.78",
		AuthorCountry: "NL",
	}
	user := &User{
		ID:          uuid.New(),
		Name:        "Alice",
		Email:       "alice@example.com",
		CreatedTime: time.Now().UTC(),
		WebsiteURL:  "https://alice.example.com",
	}

	p := NewWebhookPayload(uuid.New(), uuid.New(), WebhookEventCommentCreated, comment.CreatedTime, domain)
	p.Data = &models.WebhookPayloadData{
		Comment:   WebhookCommentDTO(comment, domain, page),
		Commenter: WebhookCommenterDTO(user, true, false),
		Page:      page.ToDTO(),
	}
	b, err := json.Marshal(p)
	if err != nil {
		t.Fatalf("Marshal() error = %v", err)
	}

	s := string(b)
	for _, forbidden := range []string{"authorIP", "authorCountry", "email", "12.34.56.78", "alice@example.com"} {
		if strings.Contains(s, forbidden) {
			t.Errorf("payload contains %q: %s", forbidden, s)
		}
	}

	// The things a consumer does need must all be there
	for _, wanted := range []string{`"specVersion":"` + WebhookSpecVersion + `"`, `"eventType":"comment.created"`, `"markdown":"First!"`, `"isPending":true`, `"pendingReason":"Anonymous comment"`, `"authorName":"Alice"`, "example.com"} {
		if !strings.Contains(s, wanted) {
			t.Errorf("payload lacks %q: %s", wanted, s)
		}
	}

	// The source comment must not have been modified in the process
	if comment.AuthorIP != "12.34.56.78" || comment.AuthorCountry != "NL" || user.Email != "alice@example.com" {
		t.Error("rendering the payload modified the source models")
	}
}

func TestDomainWebhook_DisableReason(t *testing.T) {
	now := time.Date(2026, 8, 28, 12, 0, 0, 0, time.UTC)
	streakSince := func(d time.Duration) sql.NullTime {
		return sql.NullTime{Time: now.Add(-d), Valid: true}
	}

	tests := []struct {
		name          string
		streak        int
		streakTime    sql.NullTime
		maxFailStreak int
		maxFailDays   int
		want          string
	}{
		{"healthy webhook", 0, sql.NullTime{}, 20, 7, ""},
		{"healthy webhook, old failure", 0, streakSince(100 * 24 * time.Hour), 20, 7, ""},
		{"failing, below both thresholds", 3, streakSince(time.Hour), 20, 7, ""},
		{"streak just below the threshold", 19, streakSince(time.Hour), 20, 7, ""},
		{"streak at the threshold", 20, streakSince(time.Hour), 20, 7, "20 consecutive delivery failures"},
		{"streak past the threshold", 25, streakSince(time.Hour), 20, 7, "25 consecutive delivery failures"},
		{"failing just under the max days", 2, streakSince(6*24*time.Hour + 23*time.Hour), 20, 7, ""},
		{"failing for the max days", 2, streakSince(7 * 24 * time.Hour), 20, 7, "delivery failing without interruption for 7 days"},
		{"failing for longer than the max days", 2, streakSince(30 * 24 * time.Hour), 20, 7, "delivery failing without interruption for 30 days"},
		{"failing for long, but no streak start recorded", 2, sql.NullTime{}, 20, 7, ""},
		{"streak threshold switched off", 100, streakSince(time.Hour), 0, 7, ""},
		{"time threshold switched off", 2, streakSince(300 * 24 * time.Hour), 20, 0, ""},
		{"both thresholds switched off", 100, streakSince(300 * 24 * time.Hour), 0, 0, ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			w := &DomainWebhook{CountFailStreak: tt.streak, FailStreakTime: tt.streakTime}
			if got := w.DisableReason(now, tt.maxFailStreak, tt.maxFailDays); got != tt.want {
				t.Errorf("DisableReason() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestDomainWebhook_EventsString(t *testing.T) {
	a := &DomainWebhook{Events: []WebhookEventType{WebhookEventCommentUpdated, WebhookEventCommentCreated}}
	b := &DomainWebhook{Events: []WebhookEventType{WebhookEventCommentCreated, WebhookEventCommentUpdated}}
	if got, want := a.EventsString(), "comment.created,comment.updated"; got != want {
		t.Errorf("EventsString() = %q, want %q", got, want)
	}
	// The order a subscription is listed in isn't a change
	if a.EventsString() != b.EventsString() {
		t.Error("EventsString() differs for the same subscription listed in another order")
	}
	if got := (&DomainWebhook{}).EventsString(); got != "" {
		t.Errorf("EventsString() = %q for no events, want \"\"", got)
	}
}
