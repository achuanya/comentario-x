package svc

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/doug-martin/goqu/v9/exp"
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
	// Record adds an entry about a successful action, in the service's transaction, so that an error rolls the action
	// back. Without a transaction (none given, or the database doesn't support them), the action can't be undone, so
	// a failure to record is logged and nil returned. Does nothing if the audit log is disabled
	Record(ac *AuditContext, e *AuditEvent) error
	// RecordDetached adds an entry with the given outcome in a transaction of its own, which is committed at once.
	// Meant for an outcome the caller's transaction won't keep, such as a refused or failed attempt. Does nothing if
	// the audit log is disabled
	RecordDetached(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error
	// RecordThrottled is like RecordDetached, but meant for an event anyone can cause over and over, such as a failed
	// sign-in. Past a cap per requester IP and in total over a window, the entry is only counted; the counts are
	// recorded as one summary entry per action once the window closes
	RecordThrottled(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error
	// ResetThrottle discards the counters accumulated by RecordThrottled, without recording a summary
	ResetThrottle()
	// List returns a page of entries matching the given filter, newest first
	List(f *AuditFilter) ([]*data.AuditEntry, error)
	// ExistingIDs returns which of the users, domains, comments, and webhooks the given entries refer to (as their
	// actor, object, or domain) still exist, as a set of IDs
	ExistingIDs(es []*data.AuditEntry) (map[uuid.UUID]bool, error)
}

//----------------------------------------------------------------------------------------------------------------------

// AuditFilter selects audit entries to list. A zero value selects all of them
type AuditFilter struct {
	PluginIDs   []string             // IDs of the plugins that recorded the entries, an empty one standing for the host; empty for any
	Action      string               // Action name, or its beginning ending with a dot ("user." for user.*); empty for any
	ActorUserID *uuid.UUID           // ID of the acting user
	ObjectType  string               // Type of the object acted on
	ObjectID    *uuid.UUID           // ID of the object acted on
	DomainID    *uuid.UUID           // ID of the domain the entries belong to
	Outcome     data.AuditOutcome    // Outcome of the action
	Method      string               // Authentication method recorded in the entries' details
	From        *time.Time           // Earliest time of the entries, inclusive
	To          *time.Time           // Latest time of the entries, exclusive
	Audiences   []data.AuditAudience // Audiences the entries must be meant for; empty for any
	SubjectID   *uuid.UUID           // ID of a user who must be either the actor or the object (of type user)
	Before      *uuid.UUID           // ID of the last entry of the previous page; nil for the first page
}

// AddPluginID adds the given ID to the PluginIDs list
func (af *AuditFilter) AddPluginID(id string) {
	af.PluginIDs = append(af.PluginIDs, id)
}

//----------------------------------------------------------------------------------------------------------------------

// AuditContext tells who is acting and from where, and which request or task the entries recorded with it belong to
type AuditContext struct {
	Actor         *data.User // Acting user; nil for the system itself
	IP            string     // Requester IP, as received; empty when there's no request
	CorrelationID uuid.UUID  // ID shared by all entries recorded on behalf of one request or task
}

// NewAuditContext returns a new AuditContext for a request made by the given user, which can be nil for an
// unauthenticated request. The correlation ID is the request's, so that all entries recorded on its behalf share it;
// a request without one gets a new ID
func NewAuditContext(actor *data.User, r *http.Request) *AuditContext {
	ac := &AuditContext{Actor: actor, CorrelationID: auditCorrelationID(r)}
	if r != nil {
		ac.IP = util.UserIP(r)
	}
	if actor == nil {
		ac.Actor = data.AnonymousUser
	}
	return ac
}

// auditCorrelationID returns the correlation ID the given request carries, or a new one if it carries none or is nil
func auditCorrelationID(r *http.Request) uuid.UUID {
	if id, ok := util.RequestCorrelationID(r); ok {
		return id
	}
	return uuid.New()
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
	pluginID string         // ID of the plugin recording the entries; empty for the host
	throttle *auditThrottle // Throttle of the entries recorded with RecordThrottled; nil for no throttling
}

func (svc *auditService) Record(ac *AuditContext, e *AuditEvent) error {
	// Skip if the audit log is disabled
	if config.ServerConfig.NoAudit {
		return nil
	}
	err := svc.record(svc.dbx(), ac, e, data.AuditOutcomeSuccess)

	// Without a transaction, the action is already saved and can't be undone, so its entry mustn't fail it
	if err != nil && svc.tx == nil {
		logger.Errorf("auditService.Record(%q): entry lost: %v", e.Action, err)
		return nil
	}
	return err
}

func (svc *auditService) RecordDetached(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error {
	// Skip if the audit log is disabled
	if config.ServerConfig.NoAudit {
		return nil
	}
	return svc.db.WithTx(func(tx *persistence.DatabaseTx) error {
		x := persistence.DBX(svc.db)
		// tx will be nil if the database doesn't support transactions (e.g. SQLite3)
		if tx != nil {
			x = tx
		}
		return svc.record(x, ac, e, outcome)
	})
}

func (svc *auditService) RecordThrottled(ac *AuditContext, e *AuditEvent, outcome data.AuditOutcome) error {
	// Skip if the audit log is disabled, or the throttle holds the entry back
	if config.ServerConfig.NoAudit || svc.throttle != nil && ac != nil && e != nil && !svc.throttle.allow(ac.IP, e) {
		return nil
	}
	return svc.RecordDetached(ac, e, outcome)
}

func (svc *auditService) ResetThrottle() {
	if svc.throttle != nil {
		svc.throttle.reset()
	}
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

func (svc *auditService) List(f *AuditFilter) ([]*data.AuditEntry, error) {
	logger.Debugf("auditService.List(%#v)", f)

	// Query a page of entries
	var es []*data.AuditEntry
	if err := stmtListAuditEntries(svc.dbx(), f, svc.db.JSONText).ScanStructs(&es); err != nil {
		return nil, translateDBErrors("auditService.List/ScanStructs", err)
	}
	return es, nil
}

func (svc *auditService) ExistingIDs(es []*data.AuditEntry) (map[uuid.UUID]bool, error) {
	// Collect the IDs to check, by the table holding them
	ids := map[string][]uuid.UUID{}
	add := func(table string, id uuid.NullUUID) {
		if id.Valid && !slices.Contains(ids[table], id.UUID) {
			ids[table] = append(ids[table], id.UUID)
		}
	}
	for _, e := range es {
		add("cm_users", e.ActorUserID)
		add("cm_domains", e.DomainID)
		if table, ok := auditObjectTables[e.ObjectType]; ok {
			add(table, e.ObjectID)
		}
	}

	// Find which of them exist
	res := make(map[uuid.UUID]bool)
	for table, tids := range ids {
		var found []uuid.UUID
		if err := svc.dbx().From(table).Select("id").Where(goqu.C("id").In(tids)).ScanVals(&found); err != nil {
			return nil, translateDBErrors("auditService.ExistingIDs/ScanVals", err)
		}
		for _, id := range found {
			res[id] = true
		}
	}
	return res, nil
}

// auditObjectTables maps the types of the objects the host knows to the tables holding them. A plugin's entry of one of
// these types is about the host's object as well
var auditObjectTables = map[string]string{
	data.AuditObjectComment: "cm_comments",
	data.AuditObjectDomain:  "cm_domains",
	data.AuditObjectUser:    "cm_users",
	data.AuditObjectWebhook: "cm_domain_webhooks",
}

// stmtListAuditEntries returns a statement selecting a page of audit entries matching the given filter, newest first.
// jsonText makes an expression extracting a key from a JSON column, which is database-specific
func stmtListAuditEntries(x persistence.DBX, f *AuditFilter, jsonText func(col, key string) exp.LiteralExpression) *goqu.SelectDataset {
	// The entries are ordered by time, then by ID, which only breaks ties: being a UUIDv7, it follows the time anyway
	q := x.From("cm_audit_log").
		Order(goqu.C("ts_created").Desc(), goqu.C("id").Desc()).
		Limit(util.ResultPageSize)

	// Apply the filter
	if len(f.PluginIDs) > 0 {
		q = q.Where(goqu.C("plugin_id").In(f.PluginIDs))
	}
	if a := f.Action; strings.HasSuffix(a, ".") {
		// The action is supposed to be validated with ValidAuditActionFilter(), which leaves no LIKE wildcards in it
		q = q.Where(goqu.C("action").Like(a + "%"))
	} else if a != "" {
		q = q.Where(goqu.C("action").Eq(a))
	}
	if f.ActorUserID != nil {
		q = q.Where(goqu.C("actor_user_id").Eq(f.ActorUserID))
	}
	if f.ObjectType != "" {
		q = q.Where(goqu.C("object_type").Eq(f.ObjectType))
	}
	if f.ObjectID != nil {
		q = q.Where(goqu.C("object_id").Eq(f.ObjectID))
	}
	if f.DomainID != nil {
		q = q.Where(goqu.C("domain_id").Eq(f.DomainID))
	}
	if f.Outcome != "" {
		q = q.Where(goqu.C("outcome").Eq(string(f.Outcome)))
	}
	if f.Method != "" {
		// No index serves this one: the other filters, and the time, narrow the rows down first
		q = q.Where(jsonText("details", "method").Eq(f.Method))
	}
	if f.From != nil {
		q = q.Where(goqu.C("ts_created").Gte(f.From.UTC()))
	}
	if f.To != nil {
		q = q.Where(goqu.C("ts_created").Lt(f.To.UTC()))
	}
	if len(f.Audiences) > 0 {
		q = q.Where(goqu.C("audience").In(f.Audiences))
	}
	if f.SubjectID != nil {
		q = q.Where(goqu.Or(
			goqu.C("actor_user_id").Eq(f.SubjectID),
			goqu.And(goqu.C("object_type").Eq(data.AuditObjectUser), goqu.C("object_id").Eq(f.SubjectID))))
	}

	// Continue after the cursor entry: older than it, or as old with a lower ID. An entry that's gone (cleaned up)
	// yields no time, hence no rows: the list has ended anyway
	if f.Before != nil {
		ts := x.From("cm_audit_log").Select("ts_created").Where(goqu.C("id").Eq(f.Before))
		q = q.Where(goqu.Or(
			goqu.C("ts_created").Lt(ts),
			goqu.And(goqu.C("ts_created").Eq(ts), goqu.C("id").Lt(f.Before))))
	}
	return q
}

// stmtDeleteStaleAuditEntries returns a statement deleting at most limit audit entries recorded before the given time.
// The limit keeps a single run from holding a long lock on a large table
func stmtDeleteStaleAuditEntries(x persistence.DBX, before time.Time, limit uint) *goqu.DeleteDataset {
	return x.Delete("cm_audit_log").
		Where(goqu.C("id").In(
			x.From("cm_audit_log").Select("id").Where(goqu.C("ts_created").Lt(before.UTC())).Limit(limit)))
}

// stmtInsertAuditEntry returns a statement inserting the given audit entry
func stmtInsertAuditEntry(x persistence.DBX, e *data.AuditEntry) *goqu.InsertDataset {
	return x.Insert("cm_audit_log").Rows(e)
}

// auditDetailsShrinkLimits are the byte lengths shrinkAuditDetails() cuts string values down to, in turn, until the
// details fit
var auditDetailsShrinkLimits = []int{1024, 128, 16}

// marshalAuditDetails serialises the given details into JSON. Unlike json.Marshal(), it leaves HTML characters alone:
// the details are never rendered as HTML, and escaping them would make each take six bytes instead of one
func marshalAuditDetails(v any) ([]byte, error) {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(buf.Bytes(), []byte("\n")), nil
}

// shrinkAuditDetails cuts down the string values of the given JSON details object until it fits in
// data.MaxAuditDetailsLength, marking the details with "truncated". If that isn't enough, the details are reduced to
// the mark alone
func shrinkAuditDetails(b []byte) ([]byte, error) {
	// Parse the details, keeping numbers as they are
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return nil, err
	}

	// Cut the strings ever shorter, until the details fit
	for _, limit := range auditDetailsShrinkLimits {
		sm := truncateAuditStrings(m, limit).(map[string]any)
		sm["truncated"] = true
		if r, err := marshalAuditDetails(sm); err != nil {
			return nil, err
		} else if len(r) <= data.MaxAuditDetailsLength {
			return r, nil
		}
	}
	return marshalAuditDetails(map[string]any{"truncated": true})
}

// truncateAuditStrings returns a copy of the given parsed JSON value with every string in it truncated to the given
// byte length
func truncateAuditStrings(v any, maxLen int) any {
	switch x := v.(type) {
	case string:
		return util.TruncateStr(x, maxLen)
	case map[string]any:
		r := make(map[string]any, len(x))
		for k, xv := range x {
			r[k] = truncateAuditStrings(xv, maxLen)
		}
		return r
	case []any:
		r := make([]any, len(x))
		for i, xv := range x {
			r[i] = truncateAuditStrings(xv, maxLen)
		}
		return r
	}
	return v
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
		b, err := marshalAuditDetails(e.Details)
		if err != nil {
			return nil, fmt.Errorf("%w: details: %v", ErrInvalidAuditEvent, err)
		}

		// Details too long are a plugin's error to deal with. The host's own entry is never refused for its size,
		// which would fail the action it records: its values are cut down instead
		if len(b) > data.MaxAuditDetailsLength {
			if pluginID != "" {
				return nil, fmt.Errorf("%w: details are %d bytes long", ErrInvalidAuditEvent, len(b))
			}
			if b, err = shrinkAuditDetails(b); err != nil {
				return nil, fmt.Errorf("%w: details: %v", ErrInvalidAuditEvent, err)
			}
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

// ValidAuditActionFilter returns whether the given string is valid as AuditFilter.Action: empty, an action name, or
// its beginning ending with a dot
func ValidAuditActionFilter(s string) bool {
	return s == "" || len(s) <= data.MaxAuditActionLength && auditNameRegex.MatchString(strings.TrimSuffix(s, "."))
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
