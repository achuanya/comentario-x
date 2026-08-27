package data

import (
	"database/sql"
	"encoding/json"
	"reflect"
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

func TestSubscribableWebhookEventTypes(t *testing.T) {
	ms := SubscribableWebhookEventTypes()
	if len(ms) == 0 {
		t.Fatal("SubscribableWebhookEventTypes() returned nothing")
	}
	for _, m := range ms {
		if !m.Subscribable {
			t.Errorf("SubscribableWebhookEventTypes() returned non-subscribable %q", m.ID)
		}
		if m.ID == WebhookEventPing {
			t.Error("SubscribableWebhookEventTypes() returned the ping event type")
		}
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

func TestWebhookDelivery_IsTerminal(t *testing.T) {
	tests := []struct {
		status WebhookDeliveryStatus
		want   bool
	}{
		{WebhookDeliveryPending, false},
		{WebhookDeliverySending, false},
		{WebhookDeliverySuccess, true},
		{WebhookDeliveryFailed, true},
		{WebhookDeliveryDropped, true},
	}
	for _, tt := range tests {
		t.Run(string(tt.status), func(t *testing.T) {
			d := &WebhookDelivery{Status: tt.status, LeaseUntil: sql.NullTime{}}
			if got := d.IsTerminal(); got != tt.want {
				t.Errorf("IsTerminal() = %v, want %v", got, tt.want)
			}
		})
	}
}
