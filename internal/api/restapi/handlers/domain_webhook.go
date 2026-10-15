package handlers

import (
	"database/sql"
	"time"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func DomainWebhookDelete(params api_general.DomainWebhookDeleteParams, user *data.User) middleware.Responder {
	// Fetch the webhook, verifying the user can manage the domain
	w, d, errm := domainWebhookGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Delete the webhook
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.WebhookService(tx).Delete(&w.ID); err != nil {
			return err
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditWebhookEvent("webhook.delete", d, w, nil))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookDeleteNoContent()
}

func DomainWebhookDeliveryGet(params api_general.DomainWebhookDeliveryGetParams, user *data.User) middleware.Responder {
	// Fetch the delivery, verifying the user can manage its domain
	dl, errm := domainWebhookDeliveryGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainWebhookDeliveryGetOK().
		WithPayload(&api_general.DomainWebhookDeliveryGetOKBody{Delivery: dl.ToDTO()})
}

func DomainWebhookDeliveryList(params api_general.DomainWebhookDeliveryListParams, user *data.User) middleware.Responder {
	// Fetch the webhook, verifying the user can manage the domain
	w, _, errm := domainWebhookGet(params.WebhookID, user)
	if errm != nil {
		return errm
	}

	// Fetch the webhook's deliveries
	ds, err := svc.Services.WebhookService(nil).
		ListDeliveries(&w.ID, data.WebhookDeliveryStatus(conv.Value(params.Status)), data.PageIndex(params.Page))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookDeliveryListOK().
		WithPayload(&api_general.DomainWebhookDeliveryListOKBody{
			Deliveries: data.SliceToDTOs[*data.WebhookDelivery, *models.WebhookDelivery](ds),
		})
}

func DomainWebhookGet(params api_general.DomainWebhookGetParams, user *data.User) middleware.Responder {
	// Fetch the webhook, verifying the user can manage the domain
	w, _, errm := domainWebhookGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainWebhookGetOK().WithPayload(&api_general.DomainWebhookGetOKBody{Webhook: w.ToDTO()})
}

func DomainWebhookList(params api_general.DomainWebhookListParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(params.Domain, user, true)
	if errm != nil {
		return errm
	}

	// Fetch the domain's webhooks
	ws, err := svc.Services.WebhookService(nil).ListByDomain(&d.ID, conv.Value(params.Filter), data.PageIndex(params.Page))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookListOK().
		WithPayload(&api_general.DomainWebhookListOKBody{
			Webhooks: data.SliceToDTOs[*data.DomainWebhook, *models.DomainWebhook](ws),
		})
}

func DomainWebhookNew(params api_general.DomainWebhookNewParams, user *data.User) middleware.Responder {
	// Make sure the feature is switched on
	if errm := verifyWebhooksEnabled(); errm != nil {
		return errm
	}

	// Find the domain and verify the user's privileges
	d, _, errm := domainGetWithUser(params.Domain, user, true)
	if errm != nil {
		return errm
	}

	// Verify the domain hasn't run out of webhook slots
	whSvc := svc.Services.WebhookService(nil)
	if cnt, err := whSvc.CountByDomain(&d.ID); err != nil {
		return newError(err)
	} else if maxCnt := config.ServerConfig.Webhooks.MaxPerDomain; cnt >= maxCnt {
		return exmodels.ErrorInvalidPropertyValue.WithDetails(
			util.If(maxCnt == 1, "only one webhook is allowed per domain", "the maximum number of webhooks per domain is reached"))
	}

	// Fill in a new webhook from the request
	w := &data.DomainWebhook{
		ID:          uuid.New(),
		DomainID:    d.ID,
		CreatedTime: time.Now().UTC(),
		UserCreated: uuid.NullUUID{UUID: user.ID, Valid: true},
	}
	w.FromDTO(params.Body)

	// Validate the webhook
	if errm := domainWebhookValidate(w); errm != nil {
		return errm
	}

	// Generate a signing secret. It's returned exactly once, right here, and never again by any endpoint
	secret, err := w.SecretNew()
	if err != nil {
		return newError(err)
	}

	// Persist the webhook and its subscriptions
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.WebhookService(tx).Create(w); err != nil {
			return err
		}

		// Post an audit record
		return audit(
			tx,
			user,
			params.HTTPRequest,
			svc.AuditWebhookEvent(
				"webhook.create",
				d,
				w,
				data.AuditDetails{"url": w.RedactedURL(), "isEnabled": w.IsEnabled, "events": w.EventsString()}))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookNewOK().
		WithPayload(&api_general.DomainWebhookNewOKBody{Webhook: w.ToDTO(), Secret: secret})
}

func DomainWebhookRedeliver(params api_general.DomainWebhookRedeliverParams, user *data.User) middleware.Responder {
	// Make sure the feature is switched on
	if errm := verifyWebhooksEnabled(); errm != nil {
		return errm
	}

	// Fetch the delivery, verifying the user can manage its domain
	dl, errm := domainWebhookDeliveryGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Queue the stored payload for delivery again
	nd, err := svc.Services.WebhookService(nil).Redeliver(dl)
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookRedeliverOK().
		WithPayload(&api_general.DomainWebhookRedeliverOKBody{Delivery: nd.ToDTO()})
}

func DomainWebhookSecretNew(params api_general.DomainWebhookSecretNewParams, user *data.User) middleware.Responder {
	// Make sure the feature is switched on
	if errm := verifyWebhooksEnabled(); errm != nil {
		return errm
	}

	// Fetch the webhook, verifying the user can manage the domain
	w, d, errm := domainWebhookGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Generate and store a new secret, invalidating the previous one
	var secret string
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		var e error
		if secret, e = svc.Services.WebhookService(tx).UpdateSecret(w); e != nil {
			return e
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditWebhookEvent("webhook.secret.new", d, w, nil))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookSecretNewOK().
		WithPayload(&api_general.DomainWebhookSecretNewOKBody{Secret: secret})
}

func DomainWebhookTest(params api_general.DomainWebhookTestParams, user *data.User) middleware.Responder {
	// Make sure the feature is switched on
	if errm := verifyWebhooksEnabled(); errm != nil {
		return errm
	}

	// Fetch the webhook, verifying the user can manage the domain
	w, d, errm := domainWebhookGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Render a ping payload. It carries no data beyond the envelope: its point is to answer "is my endpoint reachable
	// and does it verify my signature", not to exercise any specific event type
	eventID := uuid.New()
	p := data.NewWebhookPayload(eventID, w.ID, data.WebhookEventPing, time.Now().UTC(), d)
	body, err := p.MarshalBinary()
	if err != nil {
		return newError(err)
	}

	// Deliver it synchronously. Unlike a queued delivery, a test is neither persisted nor retried, and it leaves the
	// webhook's health counters alone
	res := svc.Services.WebhookDispatcher().Attempt(w, data.WebhookEventPing, eventID, uuid.New(), 1, body)

	// Succeeded
	return api_general.NewDomainWebhookTestOK().
		WithPayload(&api_general.DomainWebhookTestOKBody{Result: res.ToDTO()})
}

func DomainWebhookUpdate(params api_general.DomainWebhookUpdateParams, user *data.User) middleware.Responder {
	// Make sure the feature is switched on
	if errm := verifyWebhooksEnabled(); errm != nil {
		return errm
	}

	// Fetch the webhook, verifying the user can manage the domain
	w, d, errm := domainWebhookGet(params.UUID, user)
	if errm != nil {
		return errm
	}

	// Keep the properties as they are now, to record what has changed
	oldWH := *w
	oldEvents := w.EventsString()

	// Apply the request. Re-enabling a webhook that was switched off clears the reason it was switched off for
	wasEnabled := w.IsEnabled
	w.FromDTO(params.Body)
	if w.IsEnabled && !wasEnabled {
		w.CountFailStreak = 0
		w.DisabledTime = sql.NullTime{}
		w.DisabledReason = ""
	}

	// Validate the webhook
	if errm := domainWebhookValidate(w); errm != nil {
		return errm
	}

	// Persist the changes
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.WebhookService(tx).Update(w); err != nil {
			return err
		}

		// Collect what has changed, if anything. The URL is only recorded redacted, as it often carries an access token:
		// a change hidden by the redaction is recorded without the values
		oldURL, newURL := oldWH.RedactedURL(), w.RedactedURL()
		changes := data.AuditChanges{}.
			Add("name", oldWH.Name, w.Name).
			// Only one of the two below adds an entry: Add() skips equal values, and then AddSecret() may add one
			Add("url", oldURL, newURL).
			AddSecret("url", oldURL == newURL && oldWH.URL != w.URL).
			Add("isEnabled", oldWH.IsEnabled, w.IsEnabled).
			Add("events", oldEvents, w.EventsString())
		if len(changes) == 0 {
			return nil
		}

		// Post an audit record
		return audit(tx, user, params.HTTPRequest, svc.AuditWebhookEvent("webhook.update", d, w, changes.Details()))
	}); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewDomainWebhookUpdateNoContent()
}

// domainWebhookGet parses a string UUID and fetches the corresponding webhook and its domain, verifying the current
// user is allowed to manage that domain. Anything short of a domain owner has no business seeing a webhook: it's an
// export channel for everything on the domain
func domainWebhookGet(webhookID strfmt.UUID, user *data.User) (*data.DomainWebhook, *data.Domain, *exmodels.Error) {
	// Extract the webhook ID
	whUUID, errm := parseUUID(webhookID)
	if errm != nil {
		return nil, nil, errm
	}

	// Fetch the webhook
	w, err := svc.Services.WebhookService(nil).FindByID(whUUID)
	if err != nil {
		return nil, nil, newError(err)
	}

	// Find the webhook's domain and verify the user's privileges
	domain, _, errm := domainGetWithUser(strfmt.UUID(w.DomainID.String()), user, true)
	if errm != nil {
		return nil, nil, errm
	}

	// Succeeded
	return w, domain, nil
}

// domainWebhookDeliveryGet parses a string UUID and fetches the corresponding delivery, verifying the current user is
// allowed to manage the domain its webhook is registered on
func domainWebhookDeliveryGet(deliveryID strfmt.UUID, user *data.User) (*data.WebhookDelivery, *exmodels.Error) {
	// Extract the delivery ID
	dlUUID, errm := parseUUID(deliveryID)
	if errm != nil {
		return nil, errm
	}

	// Fetch the delivery
	dl, err := svc.Services.WebhookService(nil).FindDeliveryByID(dlUUID)
	if err != nil {
		return nil, newError(err)
	}

	// Fetch the webhook it belongs to, which is what verifies the user's privileges
	if _, _, errm := domainWebhookGet(strfmt.UUID(dl.WebhookID.String()), user); errm != nil {
		return nil, errm
	}

	// Succeeded
	return dl, nil
}

// domainWebhookValidate verifies the given webhook can be stored as-is
func domainWebhookValidate(w *data.DomainWebhook) *exmodels.Error {
	// Validate the target URL
	if errm := Verifier.AbsoluteURL(w.URL, config.ServerConfig.Webhooks.AllowInsecure); errm != nil {
		return errm
	}

	// A webhook subscribed to nothing would never fire
	if len(w.Events) == 0 {
		return exmodels.ErrorMissingPropertyValue.WithDetails("events: at least one event type must be selected")
	}

	// Succeeded
	return nil
}

// verifyWebhooksEnabled checks the instance-wide webhook kill switches. Read-only and delete operations deliberately
// don't use it, so that existing webhooks stay inspectable and removable while the feature is switched off
func verifyWebhooksEnabled() *exmodels.Error {
	if config.ServerConfig.Webhooks.Disable ||
		!svc.Services.DynConfigService().GetBool(data.ConfigKeyIntegrationsWebhooksEnabled) {
		return exmodels.ErrorFeatureDisabled
	}
	return nil
}
