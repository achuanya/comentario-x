package handlers

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func AuditList(params api_general.AuditListParams, user *data.User) middleware.Responder {
	// Verify the user is a superuser
	if errm := Verifier.UserIsSuperuser(user); errm != nil {
		return errm
	}

	// Make up a filter
	f := &svc.AuditFilter{
		Action:     conv.Value(params.Action),
		ObjectType: conv.Value(params.ObjectType),
		Outcome:    intf.AuditOutcome(conv.Value(params.Outcome)),
		Method:     conv.Value(params.Method),
		From:       auditTime(params.From),
		To:         auditTime(params.To),
	}
	if !svc.ValidAuditActionFilter(f.Action) {
		return exmodels.ErrorInvalidPropertyValue.WithDetails("action")
	}
	if src := conv.Value(params.Source); src == "host" {
		f.AddPluginID("")
	} else if id, ok := strings.CutPrefix(src, "plugin:"); ok {
		f.AddPluginID(id)
	}
	for _, p := range []struct {
		dst **uuid.UUID
		src *strfmt.UUID
	}{
		{&f.ActorUserID, params.ActorUserID},
		{&f.ObjectID, params.ObjectID},
		{&f.DomainID, params.DomainID},
		{&f.Before, params.Before},
	} {
		var errm *exmodels.Error
		if *p.dst, errm = parseUUIDPtr(p.src); errm != nil {
			return errm
		}
	}

	// Fetch the entries
	es, errm := auditListEntries(f, params.HTTPRequest, intf.AuditAudienceSuperuser)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewAuditListOK().WithPayload(&api_general.AuditListOKBody{Entries: es})
}

func CurUserAuditList(params api_general.CurUserAuditListParams, user *data.User) middleware.Responder {
	// Parse the cursor
	before, errm := parseUUIDPtr(params.Before)
	if errm != nil {
		return errm
	}

	// Fetch the entries the user may read about themselves
	es, errm := auditListEntries(
		&svc.AuditFilter{SubjectID: &user.ID, Before: before},
		params.HTTPRequest,
		intf.AuditAudienceSelf)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewCurUserAuditListOK().WithPayload(&api_general.CurUserAuditListOKBody{Entries: es})
}

func DomainAuditList(params api_general.DomainAuditListParams, user *data.User) middleware.Responder {
	// Find the domain and verify the user can manage it
	d, _, errm := domainGetWithUser(params.UUID, user, true)
	if errm != nil {
		return errm
	}

	// Parse the cursor
	before, errm := parseUUIDPtr(params.Before)
	if errm != nil {
		return errm
	}

	// A "superuser" sees every entry of the domain, "domain" only those meant for owners
	audience := intf.AuditAudienceSuperuser
	if !user.IsSuperuser {
		audience = intf.AuditAudienceDomain
	}

	// Fetch the entries
	es, errm := auditListEntries(&svc.AuditFilter{DomainID: &d.ID, Before: before}, params.HTTPRequest, audience)
	if errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewDomainAuditListOK().WithPayload(&api_general.DomainAuditListOKBody{Entries: es})
}

// audit records the given success event in the audit log, in the given transaction, on behalf of the user making the
// request. It's to be called once the action has succeeded, so that a failed or refused one leaves no entry. An error
// is to fail the request, which rolls the action back; tx is only nil if the database doesn't support transactions, in
// which case no error is returned for a failure to record. An action not run in a transaction is recorded with
// auditDetached() instead
func audit(tx *persistence.DatabaseTx, user *data.User, r *http.Request, e *svc.AuditEvent) error {
	return svc.Services.AuditService(tx).Record(svc.NewAuditContext(user, r), e)
}

// correlationID returns the correlation ID of the given request, to be passed on to plugins along with the actor, or
// nil if the request carries none
func correlationID(r *http.Request) *uuid.UUID {
	if id, ok := util.RequestCorrelationID(r); ok {
		return &id
	}
	return nil
}

// auditAttrDetails returns the details of an audit entry about a direct edit of attributes
func auditAttrDetails(changes []plugin.AttrChange, force bool) data.AuditDetails {
	cc := make(data.AuditChanges, 0, len(changes))
	for _, c := range changes {
		cc = cc.Add(c.Key, c.OldValue, c.NewValue)
	}
	m := data.AuditDetails{"changes": cc}
	if force {
		m["forced"] = true
	}
	return m
}

// auditDetached records the given event in the audit log with the given outcome, in a transaction of its own, on
// behalf of the user making the request (nil for an unauthenticated one). Meant for an action the request's own
// transaction doesn't hold: one not run in a transaction at all, which is already saved, or an outcome the transaction
// won't keep, such as a refused sign-in. A failure to record is logged and otherwise ignored: the audit log must not
// change the request's result
func auditDetached(user *data.User, r *http.Request, e *svc.AuditEvent, outcome intf.AuditOutcome) {
	if err := svc.Services.AuditService(nil).RecordDetached(svc.NewAuditContext(user, r), e, outcome); err != nil {
		logger.Errorf("auditDetached(%q): %v", e.Action, err)
	}
}

// auditThrottled records the given event with the given outcome, like auditDetached() does, but subject to throttling
func auditThrottled(user *data.User, r *http.Request, e *svc.AuditEvent, outcome intf.AuditOutcome) {
	if err := svc.Services.AuditService(nil).RecordThrottled(svc.NewAuditContext(user, r), e, outcome); err != nil {
		logger.Errorf("auditThrottled(%q): %v", e.Action, err)
	}
}

// auditSelfEvent returns an event about the given user, which the user may read as well
func auditSelfEvent(action string, u *data.User, details data.AuditDetails) *svc.AuditEvent {
	return svc.AuditUserEvent(action, u, details).WithAudience(intf.AuditAudienceSelf)
}

// auditLoginDetails returns the details of an audit entry about the given user signing in on the given host (empty for
// the Administration UI). They tell how the user authenticates: method is "local", "sso", or "federated", the latter
// with the ID of the identity provider in idp
func auditLoginDetails(u *data.User, host string) data.AuditDetails {
	m := data.AuditDetails{}
	switch {
	case u.FederatedSSO:
		m["method"] = "sso"
	case u.IsLocal():
		m["method"] = "local"
	default:
		m["method"] = "federated"
		m["idp"] = u.FederatedIdP.String
	}
	if host != "" {
		m["host"] = host
	}
	return m
}

// auditLoginFailedDetails returns the details of an audit entry about a failed sign-in attempt on the given host (empty
// for the Administration UI), made for the given reason
func auditLoginFailedDetails(reason, host string) data.AuditDetails {
	m := data.AuditDetails{"reason": reason}
	if host != "" {
		m["host"] = host
	}
	return m
}

// auditSignupDetails returns the details of an audit entry about the given user signing up on the given host (empty for
// the Administration UI)
func auditSignupDetails(u *data.User, host string) data.AuditDetails {
	m := auditLoginDetails(u, host)
	m["confirmed"] = u.Confirmed
	if u.IsSuperuser {
		m["superuser"] = true
	}
	return m
}

// auditURLHost returns the host of the given URL, or an empty string if there's none
func auditURLHost(s string) string {
	if u, err := url.Parse(s); err == nil {
		return u.Host
	}
	return ""
}

// auditListEntries fetches a page of audit entries matching the given filter and readable by the given audience the
// caller was granted, and converts them into API models fit for that audience, translated into the language of the
// request. A superuser reads entries meant for any audience; anyone else only those meant for theirs
func auditListEntries(f *svc.AuditFilter, r *http.Request, audience intf.AuditAudience) ([]*models.AuditEntry, *exmodels.Error) {
	if audience != intf.AuditAudienceSuperuser {
		f.Audiences = []intf.AuditAudience{audience}
	}

	// Fetch the entries
	as := svc.Services.AuditService(nil)
	es, err := as.List(f)
	if err != nil {
		return nil, newError(err)
	}

	// Find out which of the objects they refer to still exist. The user's own entries link to nothing
	var existing map[uuid.UUID]bool
	if audience != intf.AuditAudienceSelf {
		if existing, err = as.ExistingIDs(es); err != nil {
			return nil, newError(err)
		}
	}

	// Convert the entries
	lang := svc.Services.I18nService().GuessFrontendUserLanguage(r)
	res := make([]*models.AuditEntry, len(es))
	for i, e := range es {
		res[i] = auditEntryToDTO(e, lang, existing, audience)
	}
	return res, nil
}

// auditEntryToDTO converts the given audit entry into an API model for a reader in the given audience, with its message
// translated into the given language. existing is the set of IDs of objects that still exist. Only superusers see who
// may read the entry and its correlation ID, and domain owners don't see where the request came from
func auditEntryToDTO(e *data.AuditEntry, lang string, existing map[uuid.UUID]bool, audience intf.AuditAudience) *models.AuditEntry {
	details := e.ParsedDetails()
	dto := e.ToDTO(auditMessage(e, lang, details), details)
	dto.ActorExists = e.ActorUserID.Valid && existing[e.ActorUserID.UUID]
	dto.ObjectExists = e.ObjectID.Valid && existing[e.ObjectID.UUID]
	dto.DomainExists = e.DomainID.Valid && existing[e.DomainID.UUID]
	switch audience {
	case intf.AuditAudienceSuperuser:
		dto.Audience = string(e.Audience)
		dto.CorrelationID = strfmt.UUID(e.CorrelationID.String())
		dto.IP = e.IP.String
	case intf.AuditAudienceSelf:
		dto.IP = e.IP.String
	}
	return dto
}

// auditMessage returns the message of the given audit entry translated into the given language, using the given
// details as its parameters, or an empty string if there's no such message, for instance because the plugin that
// recorded the entry isn't loaded anymore
func auditMessage(e *data.AuditEntry, lang string, details data.AuditDetails) string {
	// A plugin's message IDs are namespaced with its ID
	id := e.MsgID
	if e.PluginID != "" {
		id = e.PluginID + util.PluginMessageIDSeparator + id
	}
	i18n := svc.Services.I18nService()
	if !i18n.HasMessage(id) {
		return ""
	}
	return i18n.TranslateMap(lang, id, details)
}

// auditTime converts an optional date-time parameter into an optional time
func auditTime(dt *strfmt.DateTime) *time.Time {
	if dt == nil {
		return nil
	}
	return new(time.Time(*dt))
}
