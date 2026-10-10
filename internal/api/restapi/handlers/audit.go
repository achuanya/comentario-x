package handlers

import (
	"net/http"
	"net/url"

	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
)

// audit records the given success event in the audit log, in the given transaction, on behalf of the user making the
// request. It's to be called once the action has succeeded, so that a failed or refused one leaves no entry
func audit(tx *persistence.DatabaseTx, user *data.User, r *http.Request, e *svc.AuditEvent) error {
	return svc.Services.AuditService(tx).Record(svc.NewAuditContext(user, r), e)
}

// auditAttrDetails returns the details of an audit entry about a direct edit of attributes
func auditAttrDetails(changes []plugin.AttrChange, force bool) map[string]any {
	cc := make(svc.AuditChanges, 0, len(changes))
	for _, c := range changes {
		cc = cc.Add(c.Key, c.OldValue, c.NewValue)
	}
	m := map[string]any{"changes": cc}
	if force {
		m["forced"] = true
	}
	return m
}

// auditDetached records the given event in the audit log with the given outcome, in a transaction of its own, on
// behalf of the user making the request (nil for an unauthenticated one). Meant for an outcome the request's own
// transaction won't keep, such as a refused sign-in. A failure to record is logged and otherwise ignored: the request
// fails for its own reason, which the audit log must not change
func auditDetached(user *data.User, r *http.Request, e *svc.AuditEvent, outcome data.AuditOutcome) {
	if err := svc.Services.AuditService(nil).RecordDetached(svc.NewAuditContext(user, r), e, outcome); err != nil {
		logger.Errorf("auditDetached(%q): %v", e.Action, err)
	}
}

// auditSelfEvent returns an event about the given user, which the user may read as well
func auditSelfEvent(action string, u *data.User, details map[string]any) *svc.AuditEvent {
	return svc.AuditUserEvent(action, u, details).WithAudience(data.AuditAudienceSelf)
}

// auditLoginDetails returns the details of an audit entry about the given user signing in on the given host (empty for
// the Administration UI). They tell how the user authenticates: method is "local", "sso", or "federated", the latter
// with the ID of the identity provider in idp
func auditLoginDetails(u *data.User, host string) map[string]any {
	m := map[string]any{}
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
func auditLoginFailedDetails(reason, host string) map[string]any {
	m := map[string]any{"reason": reason}
	if host != "" {
		m["host"] = host
	}
	return m
}

// auditSignupDetails returns the details of an audit entry about the given user signing up on the given host (empty for
// the Administration UI)
func auditSignupDetails(u *data.User, host string) map[string]any {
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
