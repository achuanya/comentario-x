package svc

import (
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/data"
)

var (
	ErrAttrsChanged = &displayableError{error: errors.New("attributes have changed in the meantime"), id: "attrs-changed", statusCode: http.StatusConflict}
	ErrAttrInvalid  = &displayableError{error: errors.New("invalid attribute change"), id: "invalid-input-data", statusCode: http.StatusBadRequest}
)

// AttrEditObjection is returned from a direct attribute edit that plugins have objected to, and that hasn't been
// applied therefore. It's not a failure as such: the edit can be repeated with force, which applies it regardless
type AttrEditObjection struct {
	Notifications []plugin.Notification // What the plugins had to say about the edit
}

func (e *AttrEditObjection) Error() string {
	return fmt.Sprintf("attribute edit objected to with %d notification(s)", len(e.Notifications))
}

//----------------------------------------------------------------------------------------------------------------------

// attrEdit is a superuser's direct edit of the attributes of a single owner, a user or a domain
type attrEdit struct {
	store     intf.AttrStore                                              // Store holding the owner's attributes
	ownerID   *uuid.UUID                                                  // ID of the owner
	ownerDesc string                                                      // Description of the owner, for the log
	actor     *data.User                                                  // Superuser making the edit
	before    func(cc []plugin.AttrChange) ([]plugin.Notification, error) // Fires the before-update event
	after     func(cc []plugin.AttrChange) error                          // Fires the after-update event
}

// apply validates and applies the given changes. Each change's OldValue is the value the superuser saw when making the
// change, and must still be the current one: otherwise the change was based on a state that no longer holds, and the
// edit fails with ErrAttrsChanged. Changes that change nothing are dropped. If plugins object to the edit and force
// is false, the edit isn't applied, and an *AttrEditObjection is returned
func (ae *attrEdit) apply(changes []plugin.AttrChange, force bool) error {
	// Validate the changes
	keys := make(map[string]bool, len(changes))
	for _, c := range changes {
		switch {
		case strings.TrimSpace(c.Key) != c.Key || c.Key == "":
			return ErrAttrInvalid.WithDetails(fmt.Sprintf("invalid key %q", c.Key))
		case keys[c.Key]:
			return ErrAttrInvalid.WithDetails(fmt.Sprintf("duplicate key %q", c.Key))
		case len(c.Key) > MaxAttrKeyLength:
			return ErrAttrInvalid.WithDetails(fmt.Sprintf("key %q is longer than %d bytes", c.Key, MaxAttrKeyLength))
		case len(c.NewValue) > MaxAttrValueLength:
			return ErrAttrInvalid.WithDetails(fmt.Sprintf("value of %q is longer than %d bytes", c.Key, MaxAttrValueLength))
		}
		keys[c.Key] = true
	}

	// Fetch the current values
	cur, err := ae.store.GetAll(ae.ownerID)
	if err != nil {
		return err
	}

	// Verify each change is based on the current value, and keep only those that change anything
	var cc []plugin.AttrChange
	for _, c := range changes {
		if v := cur[c.Key]; v != c.OldValue {
			return ErrAttrsChanged.WithDetails(c.Key)
		}
		if c.NewValue != c.OldValue {
			cc = append(cc, c)
		}
	}

	// Nothing to do if no value changes
	if len(cc) == 0 {
		return nil
	}

	// Fire the before-update event, which is where plugins can object
	nn, err := ae.before(cc)
	if err != nil {
		return err
	}
	if len(nn) > 0 {
		if !force {
			return &AttrEditObjection{Notifications: nn}
		}
		logger.Warningf("Superuser %s overrode %d objection(s) to editing attributes of %s", ae.actor, len(nn), ae.ownerDesc)
	}

	// Apply the changes, an empty value removing the attribute
	vals := make(intf.AttrValues, len(cc))
	for _, c := range cc {
		vals[c.Key] = c.NewValue
	}
	if err := ae.store.Set(ae.ownerID, vals); err != nil {
		return err
	}

	// Record the edit: it bypasses everything that normally maintains the attributes, so whoever has to work out later
	// how they came to be needs to see it
	for _, c := range cc {
		logger.Infof("Superuser %s edited attribute %q of %s: %q -> %q", ae.actor, c.Key, ae.ownerDesc, c.OldValue, c.NewValue)
	}

	// Fire the after-update event
	return ae.after(cc)
}
