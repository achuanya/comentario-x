package data

import (
	"crypto/hmac"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/util"
)

const (
	WebhookSpecVersion    = "1.0" // Version of the webhook payload specification
	WebhookSecretBytes    = 32    // Length of a webhook signing secret, in bytes
	MaxWebhookNameLength  = 255   // Maximum length allowed for DomainWebhook.Name
	MaxWebhookReasonLen   = 255   // Maximum length allowed for DomainWebhook.DisabledReason
	MaxWebhookRespBodyLen = 1000  // Maximum number of response body bytes read from, and stored for, a delivery
	MaxWebhookErrorLength = 1000  // Maximum length allowed for WebhookDelivery.ErrorText
)

// WebhookEventType is a type of an event a webhook can be subscribed to
type WebhookEventType string

const (
	WebhookEventPing            WebhookEventType = "ping"             // Test event, sent on demand and never subscribed to
	WebhookEventCommentCreated  WebhookEventType = "comment.created"  // A new comment has been posted
	WebhookEventCommentUpdated  WebhookEventType = "comment.updated"  // An existing comment has been edited
	WebhookEventCommentDeleted  WebhookEventType = "comment.deleted"  // A comment has been marked deleted
	WebhookEventCommentApproved WebhookEventType = "comment.approved" // A comment has been approved by a moderator
	WebhookEventCommentRejected WebhookEventType = "comment.rejected" // A comment has been rejected by a moderator
)

// WebhookEventSection is a key of the section a webhook event type belongs to
type WebhookEventSection string

const (
	WebhookEventSectionComments WebhookEventSection = "comments"
)

// WebhookEventTypeMeta describes a single entry of the webhook event type registry
type WebhookEventTypeMeta struct {
	ID             WebhookEventType    // ID of the event type
	Section        WebhookEventSection // Section the event type belongs to
	DescriptionKey string              // i18n message ID describing the event type, resolved by the client
	Subscribable   bool                // Whether a webhook can subscribe to this event type
}

// ToDTO converts this model into an API model
func (m *WebhookEventTypeMeta) ToDTO() *models.WebhookEventTypeMeta {
	return &models.WebhookEventTypeMeta{
		DescriptionKey: m.DescriptionKey,
		ID:             models.WebhookEventType(m.ID),
		Section:        models.WebhookEventSection(m.Section),
	}
}

// WebhookEventTypes describes every event type known to the webhook machinery. Adding a new event type is a matter of
// adding an entry here and a call to WebhookService.Emit() at the appropriate place
var WebhookEventTypes = map[WebhookEventType]*WebhookEventTypeMeta{
	WebhookEventPing: {
		ID:             WebhookEventPing,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.ping",
		Subscribable:   false,
	},
	WebhookEventCommentCreated: {
		ID:             WebhookEventCommentCreated,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.commentCreated",
		Subscribable:   true,
	},
	WebhookEventCommentUpdated: {
		ID:             WebhookEventCommentUpdated,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.commentUpdated",
		Subscribable:   true,
	},
	WebhookEventCommentDeleted: {
		ID:             WebhookEventCommentDeleted,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.commentDeleted",
		Subscribable:   true,
	},
	WebhookEventCommentApproved: {
		ID:             WebhookEventCommentApproved,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.commentApproved",
		Subscribable:   true,
	},
	WebhookEventCommentRejected: {
		ID:             WebhookEventCommentRejected,
		Section:        WebhookEventSectionComments,
		DescriptionKey: "webhookEvent.commentRejected",
		Subscribable:   true,
	},
}

// SubscribableWebhookEventTypes returns metadata of all event types a webhook can subscribe to, ordered by ID for a
// stable ordering
func SubscribableWebhookEventTypes() []*WebhookEventTypeMeta {
	var res []*WebhookEventTypeMeta
	for _, m := range WebhookEventTypes {
		if m.Subscribable {
			res = append(res, m)
		}
	}
	slices.SortFunc(res, func(a, b *WebhookEventTypeMeta) int { return strings.Compare(string(a.ID), string(b.ID)) })
	return res
}

//----------------------------------------------------------------------------------------------------------------------

// WebhookDeliveryStatus is a status of a single webhook delivery
type WebhookDeliveryStatus string

const (
	WebhookDeliveryPending WebhookDeliveryStatus = "pending" // Waiting for the next attempt
	WebhookDeliverySending WebhookDeliveryStatus = "sending" // Claimed by a dispatcher and currently in flight
	WebhookDeliverySuccess WebhookDeliveryStatus = "success" // Accepted by the endpoint (terminal)
	WebhookDeliveryFailed  WebhookDeliveryStatus = "failed"  // Rejected by the endpoint or attempts exhausted (terminal)
	WebhookDeliveryDropped WebhookDeliveryStatus = "dropped" // Never sent, for example blocked by the SSRF guard (terminal)
)

// WebhookTerminalDeliveryStatuses lists terminal webhook delivery statuses
var WebhookTerminalDeliveryStatuses = []WebhookDeliveryStatus{
	WebhookDeliverySuccess,
	WebhookDeliveryFailed,
	WebhookDeliveryDropped,
}

//----------------------------------------------------------------------------------------------------------------------

// DomainWebhook represents a webhook registered on a domain
type DomainWebhook struct {
	ID              uuid.UUID     `db:"id"                goqu:"skipupdate"` // Unique record ID
	DomainID        uuid.UUID     `db:"domain_id"         goqu:"skipupdate"` // ID of the domain
	URL             string        `db:"url"`                                 // Target URL the event payload is POSTed to
	Secret          string        `db:"secret"`                              // Signing secret as a hex string. Never leaves the backend
	Name            string        `db:"name"`                                // Optional user-provided label
	IsEnabled       bool          `db:"is_enabled"`                          // Whether deliveries are attempted
	CreatedTime     time.Time     `db:"ts_created"        goqu:"skipupdate"` // When the record was created
	UserCreated     uuid.NullUUID `db:"user_created"      goqu:"skipupdate"` // Reference to the user who created the webhook
	DisabledTime    sql.NullTime  `db:"ts_disabled"`                         // When the webhook was automatically disabled, if it was
	DisabledReason  string        `db:"disabled_reason"`                     // Why the webhook was automatically disabled
	CountFailStreak int           `db:"count_fail_streak"`                   // Number of consecutive failed deliveries
	FailStreakTime  sql.NullTime  `db:"ts_fail_streak"`                      // When the current streak of failed deliveries started
	LastSuccessTime sql.NullTime  `db:"ts_last_success"`                     // When the last successful delivery occurred
	LastFailureTime sql.NullTime  `db:"ts_last_failure"`                     // When the last failed delivery occurred

	// Event types the webhook is subscribed to. Stored in a separate table, hence no db tag (goqu is configured to
	// ignore untagged fields)
	Events []WebhookEventType
}

// FromDTO updates this model from an API model. It omits the fields that never originate from the DTO:
//   - ID
//   - DomainID
//   - Secret
//   - CreatedTime
//   - UserCreated
//   - the auto-disable and delivery statistics fields
func (w *DomainWebhook) FromDTO(dto *models.DomainWebhook) {
	w.URL = strings.TrimSpace(conv.Value(dto.URL).String())
	w.Name = util.TruncateStr(strings.TrimSpace(dto.Name), MaxWebhookNameLength)
	w.IsEnabled = conv.Value(dto.IsEnabled)

	// Deduplicate the subscriptions, dropping any unknown or non-subscribable event type
	w.Events = nil
	for _, e := range dto.Events {
		et := WebhookEventType(e)
		if m, ok := WebhookEventTypes[et]; ok && m.Subscribable && !slices.Contains(w.Events, et) {
			w.Events = append(w.Events, et)
		}
	}
	slices.Sort(w.Events)
}

// DisableReason evaluates the auto-disable rules against the webhook's health counters, returning the reason the
// webhook is to be switched off for, or an empty string if it's still healthy.
//
// There are two rules rather than one because a count alone never trips on a quiet blog: twenty failures at one comment
// a week is four months of silent breakage. Either threshold can be switched off by setting it to 0
func (w *DomainWebhook) DisableReason(now time.Time, maxFailStreak, maxFailDays int) string {
	// A webhook that isn't failing right now is healthy, no matter what its history looks like
	if w.CountFailStreak < 1 {
		return ""
	}

	// Rule 1: too many consecutive failures
	if maxFailStreak > 0 && w.CountFailStreak >= maxFailStreak {
		return fmt.Sprintf("%d consecutive delivery failures", w.CountFailStreak)
	}

	// Rule 2: failing without interruption for too long
	if maxFailDays > 0 && w.FailStreakTime.Valid {
		if d := now.Sub(w.FailStreakTime.Time); d >= time.Duration(maxFailDays)*util.OneDay {
			return fmt.Sprintf("delivery failing without interruption for %d days", int(d/util.OneDay))
		}
	}

	// The webhook is still (relatively) healthy
	return ""
}

// DisplayName returns a display label for the webhook: its Name, if any, otherwise its URL redacted, since the label
// ends up in emails and the audit log, which an access token in the URL mustn't leak to
func (w *DomainWebhook) DisplayName() string {
	if w.Name != "" {
		return w.Name
	}
	return w.RedactedURL()
}

// RedactedURL returns the webhook's URL reduced to its scheme and host, with an ellipsis standing for whatever follows
// (credentials, path, query), since that often carries an access token: "https://example.com/hook?token=x" becomes
// "https://example.com/…". A URL that cannot be parsed is reduced to the ellipsis alone
func (w *DomainWebhook) RedactedURL() string {
	u, err := url.Parse(w.URL)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return "…"
	}
	s := u.Scheme + "://" + u.Host
	if u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		s += "/…"
	}
	return s
}

// EventsString returns the event types the webhook is subscribed to, sorted and comma-separated, so that two
// subscriptions compare equal when they are, whatever the order they're listed in
func (w *DomainWebhook) EventsString() string {
	ss := make([]string, len(w.Events))
	for i, e := range w.Events {
		ss[i] = string(e)
	}
	slices.Sort(ss)
	return strings.Join(ss, ",")
}

// IsSubscribedTo returns whether the webhook is subscribed to the given event type
func (w *DomainWebhook) IsSubscribedTo(et WebhookEventType) bool {
	return slices.Contains(w.Events, et)
}

// SecretNew generates a new signing secret for the webhook
func (w *DomainWebhook) SecretNew() (string, error) {
	b, err := util.RandomBytes(WebhookSecretBytes)
	if err != nil {
		return "", err
	}
	w.Secret = hex.EncodeToString(b)
	return w.Secret, nil
}

// Sign returns the value of the signature header for the given timestamp and request body. The signature is an
// HMAC-SHA256 over "<timestamp>.<body>", which binds the payload to the moment it was signed and thus makes a captured
// delivery useless for a later replay
func (w *DomainWebhook) Sign(timestamp int64, body []byte) (string, error) {
	// Decode the secret
	key, err := hex.DecodeString(w.Secret)
	if err != nil {
		return "", fmt.Errorf("invalid webhook secret: %w", err)
	}

	// Compute the HMAC over "<timestamp>.<body>"
	mac := hmac.New(sha256.New, key)
	_, _ = fmt.Fprintf(mac, "%d.", timestamp)
	_, _ = mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil)), nil
}

// String returns a string representation of this instance
func (w *DomainWebhook) String() string {
	if w == nil {
		return "*DomainWebhook[nil]"
	}
	return fmt.Sprintf("*DomainWebhook[ID=%s, DomainID=%s, URL=%q]", w.ID, w.DomainID, w.URL)
}

// ToDTO converts this model into an API model. The signing secret is never included
func (w *DomainWebhook) ToDTO() *models.DomainWebhook {
	events := make([]models.WebhookEventType, len(w.Events))
	for i, e := range w.Events {
		events[i] = models.WebhookEventType(e)
	}
	return &models.DomainWebhook{
		CountFailStreak: int64(w.CountFailStreak),
		CreatedTime:     strfmt.DateTime(w.CreatedTime),
		DisabledReason:  w.DisabledReason,
		DisabledTime:    NullDateTime(w.DisabledTime),
		DomainID:        strfmt.UUID(w.DomainID.String()),
		Events:          events,
		FailStreakTime:  NullDateTime(w.FailStreakTime),
		HasSecret:       new(w.Secret != ""),
		ID:              strfmt.UUID(w.ID.String()),
		IsEnabled:       new(w.IsEnabled),
		LastFailureTime: NullDateTime(w.LastFailureTime),
		LastSuccessTime: NullDateTime(w.LastSuccessTime),
		Name:            w.Name,
		URL:             new(strfmt.URI(w.URL)),
		UserCreated:     NullUUIDStr(&w.UserCreated),
	}
}

//----------------------------------------------------------------------------------------------------------------------

// WebhookDelivery represents a single delivery of an event to a single webhook: a queue entry while it's pending, an
// audit log record once it reached a terminal state
type WebhookDelivery struct {
	ID              uuid.UUID             `db:"id"              goqu:"skipupdate"` // Unique record ID
	WebhookID       uuid.UUID             `db:"webhook_id"      goqu:"skipupdate"` // Reference to the webhook
	EventID         uuid.UUID             `db:"event_id"        goqu:"skipupdate"` // ID shared by all deliveries of the same event
	EventType       WebhookEventType      `db:"event_type"      goqu:"skipupdate"` // Type of the event
	Payload         string                `db:"payload"         goqu:"skipupdate"` // Rendered JSON body, signed and sent as-is
	Status          WebhookDeliveryStatus `db:"status"`                            // Status of the delivery
	Attempts        int                   `db:"attempts"`                          // Number of attempts made so far
	CreatedTime     time.Time             `db:"ts_created"      goqu:"skipupdate"` // When the record was created
	NextAttemptTime sql.NullTime          `db:"ts_next_attempt"`                   // When the next attempt is due; null once terminal
	LastAttemptTime sql.NullTime          `db:"ts_last_attempt"`                   // When the last attempt was made
	LeaseUntil      sql.NullTime          `db:"lease_until"`                       // Claim lease expiry, allowing to recover crashed deliveries
	ResponseCode    sql.NullInt32         `db:"response_code"`                     // HTTP status code of the last attempt
	ResponseMs      sql.NullInt32         `db:"response_ms"`                       // Round-trip duration of the last attempt, in ms
	ErrorText       string                `db:"error_text"`                        // Error description of the last attempt
	ResponseBody    string                `db:"response_body"`                     // Truncated response body of the last attempt
}

// ToDTO converts this model into an API model
func (d *WebhookDelivery) ToDTO() *models.WebhookDelivery {
	return &models.WebhookDelivery{
		Attempts:        int64(d.Attempts),
		CreatedTime:     strfmt.DateTime(d.CreatedTime),
		ErrorText:       d.ErrorText,
		EventID:         strfmt.UUID(d.EventID.String()),
		EventType:       models.WebhookEventType(d.EventType),
		ID:              strfmt.UUID(d.ID.String()),
		LastAttemptTime: NullDateTime(d.LastAttemptTime),
		NextAttemptTime: NullDateTime(d.NextAttemptTime),
		Payload:         d.Payload,
		ResponseBody:    d.ResponseBody,
		ResponseCode:    int64(d.ResponseCode.Int32),
		ResponseMs:      int64(d.ResponseMs.Int32),
		Status:          models.WebhookDeliveryStatus(d.Status),
		WebhookID:       strfmt.UUID(d.WebhookID.String()),
	}
}

// String returns a string representation of this instance
func (d *WebhookDelivery) String() string {
	if d == nil {
		return "*WebhookDelivery[nil]"
	}
	return fmt.Sprintf("*WebhookDelivery[ID=%s, WebhookID=%s, EventType=%q, Status=%q]", d.ID, d.WebhookID, d.EventType, d.Status)
}

//----------------------------------------------------------------------------------------------------------------------

// NewWebhookPayload creates a payload envelope for the given event. The data part is filled in by the caller
func NewWebhookPayload(eventID, webhookID uuid.UUID, eventType WebhookEventType, eventTime time.Time, domain *Domain) *models.WebhookPayload {
	return &models.WebhookPayload{
		Data:        &models.WebhookPayloadData{},
		Domain:      &models.WebhookPayloadDomain{ID: strfmt.UUID(domain.ID.String()), Host: models.Host(domain.Host), Name: domain.Name},
		EventID:     strfmt.UUID(eventID.String()),
		EventTime:   strfmt.DateTime(eventTime),
		EventType:   models.WebhookEventType(eventType),
		SpecVersion: WebhookSpecVersion,
		WebhookID:   strfmt.UUID(webhookID.String()),
	}
}

// WebhookCommentDTO converts a comment into its webhook payload representation, which is the regular comment DTO
// stripped of every piece of personal data. A webhook is a standing export to a third party that no commenter consented
// to, so the author's IP and country never make it into a payload
func WebhookCommentDTO(c *Comment, domain *Domain, page *DomainPage) *models.Comment {
	dto := c.ToDTO(domain.IsHTTPS, domain.Host, page.Path)
	dto.AuthorIP = ""
	dto.AuthorCountry = ""
	return dto
}

// WebhookCommenterDTO converts the author of a comment into its webhook payload representation: a commenter DTO without
// an email address. An all-zero ID means the comment was posted anonymously
func WebhookCommenterDTO(u *User, isCommenter, isModerator bool) *models.Commenter {
	dto := u.ToCommenter(isCommenter, isModerator)
	dto.Email = ""
	return dto
}
