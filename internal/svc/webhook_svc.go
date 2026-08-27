package svc

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

const (
	webhookLeaseDuration  = 2 * time.Minute  // How long a claimed delivery stays leased before it can be re-claimed
	webhookMaxRetryAfter  = 30 * time.Minute // Cap for the delay requested by the endpoint via the Retry-After header
	webhookRetryJitterPct = 20               // Jitter applied to every retry delay, in percent, in both directions
)

// webhookRetryDelays holds the delays between consecutive delivery attempts. Five attempts inside roughly an hour: long
// enough to ride out a deploy or a brief outage on the consumer's side, short enough for a delivery to reach its
// terminal state while the failure it represents is still current
var webhookRetryDelays = []time.Duration{
	30 * time.Second,
	2 * time.Minute,
	10 * time.Minute,
	45 * time.Minute,
}

// WebhookEvent describes a single occurrence to be delivered to every webhook subscribed to its type. It's deliberately
// event-shaped rather than comment-shaped, so that the notification machinery (email, WebSockets, webhooks) can
// eventually converge on one fan-out call
type WebhookEvent struct {
	Type   data.WebhookEventType      // Type of the event
	Time   time.Time                  // When the event occurred
	Domain *data.Domain               // Domain the event occurred on
	Data   *models.WebhookPayloadData // Event-type-specific payload data
}

// WebhookService is a service interface for dealing with domain webhooks
type WebhookService interface {
	// CountByDomain returns the number of webhooks registered on the given domain
	CountByDomain(domainID *uuid.UUID) (int, error)
	// Create registers a new webhook, including its event subscriptions
	Create(w *data.DomainWebhook) error
	// Delete the webhook with the given ID, including its subscriptions and deliveries
	Delete(id *uuid.UUID) error
	// Emit queues the given event for delivery to every enabled webhook on the domain subscribed to its type. Any error
	// is logged and discarded: a notification must never fail the operation that triggered it
	Emit(e *WebhookEvent)
	// EmitCommentCreated queues a 'comment.created' event for the given comment
	EmitCommentCreated(domain *data.Domain, page *data.DomainPage, comment *data.Comment, commenter *data.User, domainUser *data.DomainUser)
	// FindByID finds and returns a webhook by its ID, including its event subscriptions
	FindByID(id *uuid.UUID) (*data.DomainWebhook, error)
	// ListByDomain fetches and returns webhooks registered on the given domain, including their event subscriptions.
	//   - filter is an optional substring to filter the result by.
	//   - pageIndex is the page index; if negative, no pagination is applied.
	ListByDomain(domainID *uuid.UUID, filter string, pageIndex int) ([]*data.DomainWebhook, error)
	// Update the webhook by its ID, including its event subscriptions
	Update(w *data.DomainWebhook) error
	// UpdateSecret generates, stores, and returns a new signing secret for the given webhook
	UpdateSecret(w *data.DomainWebhook) (string, error)
}

// WebhookDispatcher is a service responsible for delivering queued webhook events over HTTP
type WebhookDispatcher interface {
	// Active returns whether the dispatcher is running
	Active() bool
	// Attempt synchronously makes a single delivery attempt of the given payload to the given webhook, returning its
	// outcome. It never returns an error: every failure is described by the returned result
	Attempt(w *data.DomainWebhook, eventType data.WebhookEventType, eventID, deliveryID uuid.UUID, attempt int, payload []byte) *WebhookAttemptResult
	// Nudge wakes the dispatcher up, non-blocking
	Nudge()
	// Run the dispatcher against the given database
	Run(db *persistence.Database) error
	// Shutdown the dispatcher, draining the deliveries currently in flight
	Shutdown()
}

// WebhookAttemptResult describes the outcome of a single delivery attempt
type WebhookAttemptResult struct {
	Success    bool          // Whether the endpoint accepted the delivery
	Retryable  bool          // Whether another attempt stands a chance of succeeding
	Dropped    bool          // Whether the request was never made, for example because the target was blocked
	StatusCode int           // HTTP status code returned by the endpoint, 0 if no response was received
	Elapsed    time.Duration // Round-trip duration of the request
	Body       string        // Response body, truncated to data.MaxWebhookRespBodyLen
	Error      string        // Description of the failure, empty on success
	RetryAfter time.Duration // Delay requested by the endpoint via the Retry-After header, capped
}

// ToDTO converts this result into an API model
func (r *WebhookAttemptResult) ToDTO() *models.WebhookTestResult {
	return &models.WebhookTestResult{
		ElapsedMs:    r.Elapsed.Milliseconds(),
		Error:        r.Error,
		ResponseBody: r.Body,
		ResponseCode: int64(r.StatusCode),
		Succeeded:    r.Success,
	}
}

//----------------------------------------------------------------------------------------------------------------------

// webhookService is a blueprint WebhookService implementation
type webhookService struct{ dbTxAware }

func (svc *webhookService) CountByDomain(domainID *uuid.UUID) (int, error) {
	logger.Debugf("webhookService.CountByDomain(%s)", domainID)

	// Query the webhook count
	cnt, err := svc.dbx().From("cm_domain_webhooks").Where(goqu.Ex{"domain_id": domainID}).Count()
	if err != nil {
		return 0, translateDBErrors("webhookService.CountByDomain/Count", err)
	}

	// Succeeded
	return int(cnt), nil
}

func (svc *webhookService) Create(w *data.DomainWebhook) error {
	logger.Debugf("webhookService.Create(%s)", w)

	// Insert the webhook record
	if err := persistence.ExecOne(svc.dbx().Insert("cm_domain_webhooks").Rows(w)); err != nil {
		return translateDBErrors("webhookService.Create/Insert", err)
	}

	// Insert the event subscriptions
	return svc.setEvents(&w.ID, w.Events)
}

func (svc *webhookService) Delete(id *uuid.UUID) error {
	logger.Debugf("webhookService.Delete(%s)", id)

	// Delete the webhook record. The subscriptions and the deliveries go with it, by way of the foreign keys
	if err := persistence.ExecOne(svc.dbx().Delete("cm_domain_webhooks").Where(goqu.Ex{"id": id})); err != nil {
		return translateDBErrors("webhookService.Delete/Delete", err)
	}

	// Succeeded
	return nil
}

func (svc *webhookService) Emit(e *WebhookEvent) {
	logger.Debugf("webhookService.Emit(%s on %s)", e.Type, e.Domain)

	// Don't bother if webhooks are switched off, instance-wide or by the operator
	if config.ServerConfig.Webhooks.Disable ||
		!Services.DynConfigService().GetBool(data.ConfigKeyIntegrationsWebhooksEnabled) {
		return
	}

	// Find the webhooks to deliver the event to
	ws, err := svc.listSubscribed(&e.Domain.ID, e.Type)
	if err != nil {
		logger.Errorf("webhookService.Emit: failed to fetch subscribed webhooks: %v", err)
		return
	} else if len(ws) == 0 {
		return
	}

	// The event ID is shared by every delivery of this event, so that a consumer receiving it more than once (which
	// at-least-once delivery permits) can deduplicate on it
	eventID := uuid.New()
	now := time.Now().UTC()
	queued := 0
	for _, w := range ws {
		// Render the payload for this specific webhook
		p := data.NewWebhookPayload(eventID, w.ID, e.Type, e.Time, e.Domain)
		p.Data = e.Data
		body, err := json.Marshal(p)
		if err != nil {
			logger.Errorf("webhookService.Emit: failed to render payload for %s: %v", w, err)
			continue
		}

		// Persist the delivery. From here on the event survives a restart, an outage on the consumer's side, and a bad
		// deploy
		d := &data.WebhookDelivery{
			ID:              uuid.New(),
			WebhookID:       w.ID,
			EventID:         eventID,
			EventType:       e.Type,
			Payload:         string(body),
			Status:          data.WebhookDeliveryPending,
			CreatedTime:     now,
			NextAttemptTime: sql.NullTime{Time: now, Valid: true},
		}
		if err := persistence.ExecOne(svc.dbx().Insert("cm_webhook_deliveries").Rows(d)); err != nil {
			_ = translateDBErrors("webhookService.Emit/Insert", err)
			continue
		}
		queued++
	}

	// Wake the dispatcher up so it doesn't have to wait for the next poll
	if queued > 0 {
		Services.WebhookDispatcher().Nudge()
	}
}

func (svc *webhookService) EmitCommentCreated(domain *data.Domain, page *data.DomainPage, comment *data.Comment, commenter *data.User, domainUser *data.DomainUser) {
	svc.Emit(&WebhookEvent{
		Type:   data.WebhookEventCommentCreated,
		Time:   comment.CreatedTime,
		Domain: domain,
		Data: &models.WebhookPayloadData{
			Comment:   data.WebhookCommentDTO(comment, domain, page),
			Commenter: data.WebhookCommenterDTO(commenter, domainUser.IsCommenter, domainUser.IsModerator),
			Page:      page.ToDTO(),
		},
	})
}

func (svc *webhookService) FindByID(id *uuid.UUID) (*data.DomainWebhook, error) {
	logger.Debugf("webhookService.FindByID(%s)", id)

	// Query the webhook row
	var w data.DomainWebhook
	if b, err := svc.dbx().From("cm_domain_webhooks").Where(goqu.Ex{"id": id}).ScanStruct(&w); err != nil {
		return nil, translateDBErrors("webhookService.FindByID/ScanStruct", err)
	} else if !b {
		return nil, ErrNotFound
	}

	// Fetch the webhook's event subscriptions
	if err := svc.fetchEvents([]*data.DomainWebhook{&w}); err != nil {
		return nil, err
	}

	// Succeeded
	return &w, nil
}

func (svc *webhookService) ListByDomain(domainID *uuid.UUID, filter string, pageIndex int) ([]*data.DomainWebhook, error) {
	logger.Debugf("webhookService.ListByDomain(%s, %q, %d)", domainID, filter, pageIndex)

	// Prepare a statement. Order by URL, then by ID for stable ordering
	q := svc.dbx().From("cm_domain_webhooks").
		Where(goqu.Ex{"domain_id": domainID}).
		Order(goqu.I("url").Asc(), goqu.I("id").Asc())

	// Add substring filter
	if filter != "" {
		pattern := "%" + strings.ToLower(filter) + "%"
		q = q.Where(goqu.Or(
			goqu.L(`lower("url")`).Like(pattern),
			goqu.L(`lower("name")`).Like(pattern),
		))
	}

	// Paginate if required
	if pageIndex >= 0 {
		q = q.Limit(util.ResultPageSize).Offset(uint(pageIndex) * util.ResultPageSize)
	}

	// Query the webhooks
	var ws []*data.DomainWebhook
	if err := q.ScanStructs(&ws); err != nil {
		return nil, translateDBErrors("webhookService.ListByDomain/ScanStructs", err)
	}

	// Fetch their event subscriptions
	if err := svc.fetchEvents(ws); err != nil {
		return nil, err
	}

	// Succeeded
	return ws, nil
}

func (svc *webhookService) Update(w *data.DomainWebhook) error {
	logger.Debugf("webhookService.Update(%s)", w)

	// Update the webhook record
	if err := persistence.ExecOne(svc.dbx().Update("cm_domain_webhooks").Set(w).Where(goqu.Ex{"id": &w.ID})); err != nil {
		return translateDBErrors("webhookService.Update/Update", err)
	}

	// Replace the event subscriptions
	return svc.setEvents(&w.ID, w.Events)
}

func (svc *webhookService) UpdateSecret(w *data.DomainWebhook) (string, error) {
	logger.Debugf("webhookService.UpdateSecret(%s)", w)

	// Generate a new secret
	s, err := w.SecretNew()
	if err != nil {
		return "", err
	}

	// Store it
	if err := persistence.ExecOne(svc.dbx().Update("cm_domain_webhooks").Set(goqu.Record{"secret": s}).Where(goqu.Ex{"id": &w.ID})); err != nil {
		return "", translateDBErrors("webhookService.UpdateSecret/Update", err)
	}

	// Succeeded
	return s, nil
}

// fetchEvents fetches and fills in the event subscriptions of the given webhooks
func (svc *webhookService) fetchEvents(ws []*data.DomainWebhook) error {
	// Don't bother if there's nothing to fetch for
	if len(ws) == 0 {
		return nil
	}

	// Index the webhooks by ID
	byID := make(map[uuid.UUID]*data.DomainWebhook, len(ws))
	ids := make([]uuid.UUID, len(ws))
	for i, w := range ws {
		w.Events = nil
		byID[w.ID] = w
		ids[i] = w.ID
	}

	// Query all subscriptions at once
	var dbRecs []struct {
		WebhookID uuid.UUID             `db:"webhook_id"`
		EventType data.WebhookEventType `db:"event_type"`
	}
	err := svc.dbx().From("cm_domain_webhook_events").
		Where(goqu.I("webhook_id").In(ids)).
		Order(goqu.I("event_type").Asc()).
		ScanStructs(&dbRecs)
	if err != nil {
		return translateDBErrors("webhookService.fetchEvents/ScanStructs", err)
	}

	// Distribute them over the webhooks
	for _, r := range dbRecs {
		if w, ok := byID[r.WebhookID]; ok {
			w.Events = append(w.Events, r.EventType)
		}
	}

	// Succeeded
	return nil
}

// listSubscribed returns all enabled webhooks on the given domain that are subscribed to the given event type
func (svc *webhookService) listSubscribed(domainID *uuid.UUID, et data.WebhookEventType) ([]*data.DomainWebhook, error) {
	var ws []*data.DomainWebhook
	err := svc.dbx().From(goqu.T("cm_domain_webhooks").As("w")).
		Select("w.*").
		Join(goqu.T("cm_domain_webhook_events").As("e"), goqu.On(goqu.Ex{"e.webhook_id": goqu.I("w.id")})).
		Where(goqu.Ex{"w.domain_id": domainID, "w.is_enabled": true, "e.event_type": string(et)}).
		Order(goqu.I("w.id").Asc()).
		ScanStructs(&ws)
	if err != nil {
		return nil, translateDBErrors("webhookService.listSubscribed/ScanStructs", err)
	}
	return ws, nil
}

// setEvents replaces the event subscriptions of the given webhook with the provided ones
func (svc *webhookService) setEvents(webhookID *uuid.UUID, events []data.WebhookEventType) error {
	// Remove the existing subscriptions
	if _, err := svc.dbx().Delete("cm_domain_webhook_events").Where(goqu.Ex{"webhook_id": webhookID}).Executor().Exec(); err != nil {
		return translateDBErrors("webhookService.setEvents/Delete", err)
	}

	// Don't bother inserting an empty list
	if len(events) == 0 {
		return nil
	}

	// Insert the new ones
	rows := make([]any, len(events))
	for i, e := range events {
		rows[i] = goqu.Record{"webhook_id": webhookID, "event_type": string(e)}
	}
	if _, err := svc.dbx().Insert("cm_domain_webhook_events").Rows(rows...).Executor().Exec(); err != nil {
		return translateDBErrors("webhookService.setEvents/Insert", err)
	}

	// Succeeded
	return nil
}
