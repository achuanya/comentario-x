package svc

import (
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

// ErrInvalidAuditFilter is returned when a plugin asks for audit entries with a filter that can't be applied
var ErrInvalidAuditFilter = errors.New("invalid audit filter")

// newPluginAuditLog returns a new pluginAuditLog recording entries through the given service, on behalf of the plugin
// the service is bound to
func newPluginAuditLog(as *auditService) *pluginAuditLog {
	return &pluginAuditLog{as: as, crid: uuid.New()}
}

// pluginAuditLog is an intf.AuditLog implementation recording the entries of a single plugin. The plugin's ID comes
// from the service, never from an event, so a plugin can't pass its entries for the host's or another plugin's
type pluginAuditLog struct {
	as   *auditService // Service bound to the plugin and the transaction
	crid uuid.UUID     // Correlation ID shared by the entries recorded through this log that name none of their own
}

func (l *pluginAuditLog) Record(e *intf.AuditEvent) error {
	// Skip if the audit log is disabled, before looking anything up for the event
	if config.ServerConfig.NoAudit {
		return nil
	}
	ac, ev, err := l.event(e)
	if err != nil {
		logger.Errorf("pluginAuditLog.Record(%s): %v", l.as.pluginID, err)
		return err
	}
	return l.as.Record(ac, ev)
}

func (l *pluginAuditLog) RecordDetached(e *intf.AuditEvent, outcome intf.AuditOutcome) error {
	// Skip if the audit log is disabled, before looking anything up for the event
	if config.ServerConfig.NoAudit {
		return nil
	}
	ac, ev, err := l.event(e)
	if err != nil {
		logger.Errorf("pluginAuditLog.RecordDetached(%s): %v", l.as.pluginID, err)
		return err
	}
	return l.as.RecordDetached(ac, ev, outcome)
}

func (l *pluginAuditLog) List(f *intf.AuditFilter) ([]*intf.AuditEntry, string, error) {
	if f == nil {
		f = &intf.AuditFilter{}
	}

	// Transform the plugin's filter into the audit service's filter
	af := &AuditFilter{
		PluginIDs:   []string{l.as.pluginID, ""}, // Plugin sees its own entries and the host's, and can narrow them down to either
		Action:      f.Action,
		ActorUserID: f.ActorUserID,
		ObjectType:  f.ObjectType,
		ObjectID:    f.ObjectID,
		DomainID:    f.DomainID,
		Outcome:     f.Outcome,
		From:        f.From,
		To:          f.To,
	}

	// Validate the passed PluginID: it must be the plugin's own ID or an empty string (meaning "host")
	if id := f.PluginID; id != nil {
		if *id != l.as.pluginID && *id != "" {
			return nil, "", fmt.Errorf("%w: plugin ID %q", ErrInvalidAuditFilter, *id)
		}
		af.PluginIDs = []string{*id}
	}

	// Validate the action name filter
	if !ValidAuditActionFilter(f.Action) {
		return nil, "", fmt.Errorf("%w: action %q", ErrInvalidAuditFilter, f.Action)
	}

	// Validate the "before" ID
	if f.Before != "" {
		id, err := uuid.Parse(f.Before)
		if err != nil {
			return nil, "", fmt.Errorf("%w: cursor %q", ErrInvalidAuditFilter, f.Before)
		}
		af.Before = &id
	}

	// Fetch a page of entries
	entries, err := l.as.List(af)
	if err != nil {
		return nil, "", err
	}

	// Convert them. A full page may have more after it
	res := make([]*intf.AuditEntry, len(entries))
	for i, e := range entries {
		res[i] = e.ToPluginEntry()
	}
	var next string
	if len(entries) == util.ResultPageSize {
		next = entries[len(entries)-1].ID.String()
	}
	return res, next, nil
}

// event turns the given plugin event into an audit context and the host's event, checking the actor and filling in what the
// host knows about the object
func (l *pluginAuditLog) event(e *intf.AuditEvent) (*AuditContext, *AuditEvent, error) {
	if e == nil {
		return nil, nil, fmt.Errorf("%w: no event", ErrInvalidAuditEvent)
	}

	// An entry naming its correlation ID shares it, any other takes the log's
	ac := &AuditContext{IP: e.IP, CorrelationID: l.crid}
	if e.CorrelationID != nil {
		ac.CorrelationID = *e.CorrelationID
	}

	// The actor is the plugin's to name, but has to exist. A request with no user behind it is anonymous, and no
	// request at all means the plugin acts on its own
	if e.ActorUserID != nil {
		u, err := Services.UserService(l.as.tx).FindUserByID(e.ActorUserID)
		if errors.Is(err, ErrNotFound) {
			return nil, nil, fmt.Errorf("%w: actor %s doesn't exist", ErrInvalidAuditEvent, e.ActorUserID)
		} else if err != nil {
			return nil, nil, err
		}
		ac.Actor = u
	} else if e.IP != "" {
		ac.Actor = data.AnonymousUser
	}

	// Name a user or a domain the way the host's own entries do, unless the plugin did
	name := e.ObjectName
	if name == "" && e.ObjectID != nil {
		var err error
		if name, err = l.objectName(e.ObjectType, e.ObjectID); err != nil {
			return nil, nil, err
		}
	}

	// Store the message's params along with the details, which is where the read path takes them from
	details, err := auditPluginDetails(e)
	if err != nil {
		return nil, nil, err
	}
	var msgID string
	if e.Msg != nil {
		msgID = e.Msg.ID
	}

	return ac,
		&AuditEvent{
			Action:     e.Action,
			ObjectType: e.ObjectType,
			ObjectID:   e.ObjectID,
			ObjectName: name,
			DomainID:   e.DomainID,
			Audience:   e.Audience,
			MsgID:      msgID,
			Details:    details,
		},
		nil
}

// objectName returns the label of the host object of the given type with the given ID, or an empty string if it's not
// one the host knows, or it doesn't exist
func (l *pluginAuditLog) objectName(objectType string, id *uuid.UUID) (string, error) {
	switch objectType {
	case data.AuditObjectUser:
		if u, err := Services.UserService(l.as.tx).FindUserByID(id); errors.Is(err, ErrNotFound) {
			return "", nil
		} else if err != nil {
			return "", err
		} else {
			return auditUserName(u), nil
		}
	case data.AuditObjectDomain:
		if d, err := Services.DomainService(l.as.tx).FindByID(id); errors.Is(err, ErrNotFound) {
			return "", nil
		} else if err != nil {
			return "", err
		} else {
			return d.Host, nil
		}
	}
	return "", nil
}

// auditPluginDetails returns the details of the given plugin event combined with its message's params, which are
// stored alongside each other in one JSON object
func auditPluginDetails(e *intf.AuditEvent) (map[string]any, error) {
	// Round-trip the details through JSON, which also proves they make an object
	m := map[string]any{}
	if e.Details != nil {
		b, err := json.Marshal(e.Details)
		if err != nil {
			return nil, fmt.Errorf("%w: details: %v", ErrInvalidAuditEvent, err)
		}
		if err := json.Unmarshal(b, &m); err != nil {
			return nil, fmt.Errorf("%w: details aren't a JSON object", ErrInvalidAuditEvent)
		}
	}

	// Add the params, which mustn't overwrite any of the details
	if e.Msg != nil {
		for k, v := range e.Msg.Params {
			if _, ok := m[k]; ok {
				return nil, fmt.Errorf("%w: message param %q repeats a key of the details", ErrInvalidAuditEvent, k)
			}
			if m == nil {
				m = map[string]any{}
			}
			m[k] = v
		}
	}
	return m, nil
}
