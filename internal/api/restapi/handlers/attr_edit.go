package handlers

import (
	"errors"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
)

// attrEditApply processes a superuser's direct edit of the attributes held for the given owner in the given store,
// applying it with the provided function within a transaction
func attrEditApply(
	user *data.User,
	req *models.AttrEditRequest,
	store intf.AttrStore,
	ownerID *uuid.UUID,
	apply func(tx *persistence.DatabaseTx, changes []plugin.AttrChange, force bool) error,
) (*models.AttrEditResult, *exmodels.Error) {
	// Convert the changes
	cc := make([]plugin.AttrChange, len(req.Changes))
	for i, c := range req.Changes {
		if c == nil {
			return nil, exmodels.ErrorInvalidInputData
		}
		cc[i] = plugin.AttrChange{Key: c.Key, OldValue: c.OldValue, NewValue: c.NewValue}
	}

	// Apply the edit. An objection rolls the transaction back, so that nothing the plugins may have done in response to
	// the edit outlives it
	r := &models.AttrEditResult{Applied: true}
	err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		return apply(tx, cc, req.Force)
	})
	if obj, ok := errors.AsType[*svc.AttrEditObjection](err); ok {
		// Pass the objections on, in the user's language
		r.Applied = false
		i18n := svc.Services.I18nService()
		for _, n := range obj.Notifications {
			r.Notifications = append(r.Notifications, &models.AttrEditNotification{
				Severity: exmodels.NotificationSeverityFromPlugin(n.Severity),
				Message:  i18n.Translate(user.LangID, n.ID),
				Details:  n.Details,
			})
		}
	} else if err != nil {
		return nil, newError(err)
	}

	// Fetch the attributes as they are now
	attrs, err := store.GetAll(ownerID)
	if err != nil {
		return nil, newError(err)
	}
	kvm := exmodels.KeyValueMap(attrs)
	r.Attributes = &kvm
	return r, nil
}
