package handlers

import (
	"net/http"

	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
)

// audit records the given event in the audit log, in the given transaction, on behalf of the user making the request.
// It's to be called once the action has succeeded, so that a failed or refused one leaves no entry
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
