package svc

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// ErrInvalidAuditEvent is returned when an audit event can't be recorded as it stands. It's always a programming error:
// the event is put together by code, not from user input
var ErrInvalidAuditEvent = errors.New("invalid audit event")

// auditNameRegex matches valid action names and object types: dot-separated segments, each one starting with a
// lowercase letter followed by letters and digits
var auditNameRegex = regexp.MustCompile(`^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$`)

// AuditService records actions into the audit log
type AuditService interface {
	// Record adds an entry about a successful action, in the service's transaction. Does nothing if the audit log is
	// disabled
	Record(ac *AuditContext, e *AuditEvent) error
	// RecordDetached adds an entry with the given outcome in a transaction of its own, which is committed at once.
	// Meant for an outcome the caller's transaction won't keep, such as a refused or failed attempt. Does nothing if
	// the audit log is disabled
	RecordDetached(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error
}

//----------------------------------------------------------------------------------------------------------------------

// AuditContext tells who is acting and from where. It's shared by every entry recorded on behalf of one request or
// task, which the correlation ID ties together
type AuditContext struct {
	Actor         *data.User // Acting user; nil for the system itself
	IP            string     // Requester IP, as received; empty when there's no request
	CorrelationID uuid.UUID  // ID shared by all entries recorded with this context
}

// NewAuditContext returns a new AuditContext for a request made by the given user, which can be nil for an
// unauthenticated request
func NewAuditContext(actor *data.User, r *http.Request) *AuditContext {
	ac := &AuditContext{Actor: actor, CorrelationID: uuid.New()}
	if r != nil {
		ac.IP = util.UserIP(r)
	}
	if actor == nil {
		ac.Actor = data.AnonymousUser
	}
	return ac
}

// NewSystemAuditContext returns a new AuditContext for an action the server takes on its own: a background task, a
// command-line option
func NewSystemAuditContext() *AuditContext {
	return &AuditContext{CorrelationID: uuid.New()}
}

//----------------------------------------------------------------------------------------------------------------------

// AuditEvent describes an action to be recorded in the audit log
type AuditEvent struct {
	Action     string             // Dotted action name, such as "user.ban"
	ObjectType string             // Type of the object acted on, one of the data.AuditObject* constants
	ObjectID   *uuid.UUID         // Optional ID of the object acted on
	ObjectName string             // Label of the object: an email, a host, ...
	DomainID   *uuid.UUID         // Optional domain the entry belongs to
	Audience   data.AuditAudience // Who may read the entry; empty means superusers only
	MsgID      string             // ID of the message describing the entry; empty means one derived from Action
	Details    map[string]any     // Optional message parameters, field changes, etc., stored as a JSON object
}

// WithAudience sets who may read the entry
func (e *AuditEvent) WithAudience(a data.AuditAudience) *AuditEvent {
	e.Audience = a
	return e
}

// AuditChange is a change to a single field, as an audit entry's details record it
type AuditChange struct {
	Key string `json:"key"`           // Name of the field
	Old any    `json:"old,omitempty"` // Value before the change; omitted for a value that mustn't be recorded
	New any    `json:"new,omitempty"` // Value after the change; omitted for a value that mustn't be recorded
}

// AuditChanges collects changes to fields, recording only those whose value actually changed
type AuditChanges []AuditChange

// Add appends a change of the given field, unless its value stays the same
func (cc AuditChanges) Add(key string, oldValue, newValue any) AuditChanges {
	if oldValue == newValue {
		return cc
	}
	return append(cc, AuditChange{Key: key, Old: oldValue, New: newValue})
}

// Details returns the changes as the details of an audit entry, or nil if there are none
func (cc AuditChanges) Details() map[string]any {
	if len(cc) == 0 {
		return nil
	}
	return map[string]any{"changes": cc}
}

// AddSecret appends a change of the given field without its values, if changed is true
func (cc AuditChanges) AddSecret(key string, changed bool) AuditChanges {
	if !changed {
		return cc
	}
	return append(cc, AuditChange{Key: key})
}

//----------------------------------------------------------------------------------------------------------------------

// auditService is a blueprint AuditService implementation
type auditService struct {
	dbTxAware
	pluginID string // ID of the plugin recording the entries; empty for the host
}

func (svc *auditService) Record(ac *AuditContext, e *AuditEvent) error {
	// Skip if the audit log is disabled
	if config.ServerConfig.NoAudit {
		return nil
	}
	return svc.record(svc.dbx(), ac, e, data.AuditOutcomeSuccess)
}

func (svc *auditService) RecordDetached(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error {
	// Skip if the audit log is disabled
	if config.ServerConfig.NoAudit {
		return nil
	}
	return svc.db.WithTx(func(tx *persistence.DatabaseTx) error {
		x := persistence.DBX(svc.db)
		if tx != nil {
			x = tx
		}
		return svc.record(x, ac, e, outcome)
	})
}

// record inserts an entry using the given executor
func (svc *auditService) record(x persistence.DBX, ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error {
	// Make up an entry
	entry, err := newAuditEntry(svc.pluginID, ac, e, outcome, time.Now().UTC())
	if err != nil {
		logger.Errorf("auditService.record: %v", err)
		return err
	}

	// Persist it
	if err := persistence.ExecOne(stmtInsertAuditEntry(x, entry)); err != nil {
		return translateDBErrors("auditService.record/Insert", err)
	}
	return nil
}

// stmtInsertAuditEntry returns a statement inserting the given audit entry
func stmtInsertAuditEntry(x persistence.DBX, e *data.AuditEntry) *goqu.InsertDataset {
	return x.Insert("cm_audit_log").Rows(e)
}

// newAuditEntry validates the given event and turns it into an audit entry recorded at the given time
func newAuditEntry(pluginID string, ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome, now time.Time) (*data.AuditEntry, error) {
	// Validate the context and the event
	switch {
	case ac == nil:
		return nil, fmt.Errorf("%w: no audit context", ErrInvalidAuditEvent)
	case e == nil:
		return nil, fmt.Errorf("%w: no event", ErrInvalidAuditEvent)
	case len(e.Action) > data.MaxAuditActionLength || !auditNameRegex.MatchString(e.Action):
		return nil, fmt.Errorf("%w: action %q", ErrInvalidAuditEvent, e.Action)
	case len(e.ObjectType) > data.MaxAuditObjectTypeLength || !auditNameRegex.MatchString(e.ObjectType):
		return nil, fmt.Errorf("%w: object type %q", ErrInvalidAuditEvent, e.ObjectType)
	case len(pluginID) > data.MaxAuditPluginIDLength:
		return nil, fmt.Errorf("%w: plugin ID %q", ErrInvalidAuditEvent, pluginID)
	}

	// Validate outcome
	switch outcome {
	case data.AuditOutcomeSuccess, data.AuditOutcomeDenied, data.AuditOutcomeFailed:
	default:
		return nil, fmt.Errorf("%w: outcome %q", ErrInvalidAuditEvent, outcome)
	}

	// Validate audience
	audience := e.Audience
	switch audience {
	case "":
		audience = data.AuditAudienceSuperuser
	case data.AuditAudienceSuperuser, data.AuditAudienceDomain, data.AuditAudienceSelf:
	default:
		return nil, fmt.Errorf("%w: audience %q", ErrInvalidAuditEvent, audience)
	}
	if audience == data.AuditAudienceDomain && e.DomainID == nil {
		return nil, fmt.Errorf("%w: audience %q without a domain", ErrInvalidAuditEvent, audience)
	}

	// Serialise the details, which always make a JSON object
	details := "{}"
	if len(e.Details) > 0 {
		b, err := json.Marshal(e.Details)
		if err != nil {
			return nil, fmt.Errorf("%w: details: %v", ErrInvalidAuditEvent, err)
		} else if len(b) > data.MaxAuditDetailsLength {
			return nil, fmt.Errorf("%w: details are %d bytes long", ErrInvalidAuditEvent, len(b))
		}
		details = string(b)
	}

	// Make the message ID
	msgID := e.MsgID
	if msgID == "" {
		msgID = auditMsgID(e.Action)
	}

	// Generate a time-ordered ID
	id, err := uuid.NewV7()
	if err != nil {
		return nil, err
	}

	// Fill in the entry
	entry := &data.AuditEntry{
		ID:            id,
		CreatedTime:   now,
		PluginID:      pluginID,
		Action:        e.Action,
		Outcome:       outcome,
		ObjectType:    e.ObjectType,
		ObjectID:      auditNullUUID(e.ObjectID),
		ObjectName:    util.TruncateStr(e.ObjectName, data.MaxAuditNameLength),
		DomainID:      auditNullUUID(e.DomainID),
		Audience:      audience,
		MsgID:         util.TruncateStr(msgID, data.MaxAuditMsgIDLength),
		Details:       details,
		CorrelationID: ac.CorrelationID,
	}

	// Record the actor
	switch {
	case ac.Actor == nil:
		entry.ActorKind = data.AuditActorSystem
	case ac.Actor.IsAnonymous():
		entry.ActorKind = data.AuditActorAnonymous
	default:
		entry.ActorKind = data.AuditActorUser
		entry.ActorUserID = uuid.NullUUID{UUID: ac.Actor.ID, Valid: true}
		entry.ActorName = util.TruncateStr(auditUserName(ac.Actor), data.MaxAuditNameLength)
	}

	// Record the IP, masked unless configured otherwise
	if ip := ac.IP; ip != "" {
		if !config.ServerConfig.Logging.FullIPs {
			ip = util.MaskIP(ip)
		}
		entry.IP = sql.NullString{String: util.TruncateStr(ip, data.MaxAuditIPLength), Valid: true}
	}
	return entry, nil
}

// auditMsgID derives a message ID from the given action name: "user.ban" becomes "auditUserBan"
func auditMsgID(action string) string {
	var sb strings.Builder
	sb.WriteString("audit")
	for s := range strings.SplitSeq(action, ".") {
		if s != "" {
			sb.WriteString(strings.ToUpper(s[:1]) + s[1:])
		}
	}
	return sb.String()
}

// auditNullUUID converts an optional UUID into a uuid.NullUUID
func auditNullUUID(id *uuid.UUID) uuid.NullUUID {
	if id == nil {
		return uuid.NullUUID{}
	}
	return uuid.NullUUID{UUID: *id, Valid: true}
}

// auditUserName returns the snapshot of a user's identity an audit entry keeps: their name and email
func auditUserName(u *data.User) string {
	switch {
	case u.Email == "":
		return u.Name
	case u.Name == "":
		return u.Email
	}
	return fmt.Sprintf("%s <%s>", u.Name, u.Email)
}

// AuditUserEvent returns an event about the given user, which only superusers may read
func AuditUserEvent(action string, u *data.User, details map[string]any) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: data.AuditObjectUser,
		ObjectID:   &u.ID,
		ObjectName: auditUserName(u),
		Details:    details,
	}
}

// AuditDomainUserEvent returns an event about the given user's membership in the domain with the given ID, which the
// domain's owners may read as well
func AuditDomainUserEvent(action string, domainID *uuid.UUID, u *data.User, details map[string]any) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: data.AuditObjectUser,
		ObjectID:   &u.ID,
		ObjectName: auditUserName(u),
		DomainID:   domainID,
		Audience:   data.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditDomainEvent returns an event about the given domain, which its owners may read as well
func AuditDomainEvent(action string, d *data.Domain, details map[string]any) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: data.AuditObjectDomain,
		ObjectID:   &d.ID,
		ObjectName: d.Host,
		DomainID:   &d.ID,
		Audience:   data.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditCommentEvent returns an event about the given comment on the given page of the given domain, which the domain's
// owners may read as well
func AuditCommentEvent(action string, d *data.Domain, p *data.DomainPage, c *data.Comment, details map[string]any) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: data.AuditObjectComment,
		ObjectID:   &c.ID,
		ObjectName: d.Host + p.Path,
		DomainID:   &d.ID,
		Audience:   data.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditWebhookEvent returns an event about the given webhook of the given domain, which the domain's owners may read as
// well
func AuditWebhookEvent(action string, d *data.Domain, w *data.DomainWebhook, details map[string]any) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: data.AuditObjectWebhook,
		ObjectID:   &w.ID,
		ObjectName: w.DisplayName(),
		DomainID:   &d.ID,
		Audience:   data.AuditAudienceDomain,
		Details:    details,
	}
}
