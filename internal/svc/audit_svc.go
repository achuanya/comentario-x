package svc

import (
	"database/sql"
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
	"gitlab.com/comentario/comentario/extend/intf"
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
	RecordDetached(ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome) error
	// RecordThrottled is like RecordDetached, but meant for an event anyone can cause over and over, such as a failed
	// sign-in. Past a cap per requester IP and in total over a window, the entry is only counted; the counts are
	// recorded as one summary entry per action and outcome at the next summary interval (see auditThrottle)
	RecordThrottled(ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome) error
	// ResetThrottle discards the counters accumulated by RecordThrottled, without recording a summary
	ResetThrottle()
	// List returns a page of entries matching the given filter, newest first
	List(f *AuditFilter) ([]*data.AuditEntry, error)
	// ScrubUser removes the personal data of the given user, who's being deleted, from the audit log: their name and
	// email from the entries made by or about them, including attempts made with their email before their account
	// existed, the values of their personal fields from recorded changes, and the IPs of the requests they made. The
	// user's ID stays, so that the entries still tell what the account did and what was done to it. Meant to run in the
	// transaction deleting the user, after the deletion has been recorded, which scrubs that entry, too; without a
	// transaction, a failure is logged and nil returned, like Record() does. Runs even if the audit log is disabled,
	// as it may hold entries recorded before
	ScrubUser(u *data.User) error
	// ExistingIDs returns which of the users, domains, pages, comments, and webhooks the given entries refer to (as
	// their actor, object, or domain) still exist, as a set of IDs
	ExistingIDs(es []*data.AuditEntry) (map[uuid.UUID]bool, error)
}

//----------------------------------------------------------------------------------------------------------------------

// AuditFilter selects audit entries to list. A zero value selects all of them
type AuditFilter struct {
	PluginIDs     []string             // IDs of the plugins that recorded the entries, an empty one standing for the host; empty for any
	Action        string               // Action name, or its beginning ending with a dot ("user." for user.*); empty for any
	ActorUserID   *uuid.UUID           // ID of the acting user
	ObjectType    string               // Type of the object acted on
	ObjectID      *uuid.UUID           // ID of the object acted on
	DomainID      *uuid.UUID           // ID of the domain the entries belong to
	Outcome       intf.AuditOutcome    // Outcome of the action
	CorrelationID *uuid.UUID           // ID shared by the entries recorded within one request or task
	Method        string               // Authentication method recorded in the entries' details
	From          *time.Time           // Earliest time of the entries, inclusive
	To            *time.Time           // Latest time of the entries, exclusive
	Audiences     []intf.AuditAudience // Audiences the entries must be meant for; empty for any
	SubjectID     *uuid.UUID           // ID of a user who must be either the actor or the object (of type user)
	Before        *uuid.UUID           // ID of the last entry of the previous page; nil for the first page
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
	ObjectType string             // Type of the object acted on, one of the intf.AuditObject* constants
	ObjectID   *uuid.UUID         // Optional ID of the object acted on
	ObjectName string             // Label of the object: an email, a host, ...
	DomainID   *uuid.UUID         // Optional domain the entry belongs to
	Audience   intf.AuditAudience // Who may read the entry; empty means superusers only
	MsgID      string             // ID of the message describing the entry; empty means one derived from Action
	Details    data.AuditDetails  // Optional message parameters, field changes, etc.
}

// WithAudience sets who may read the entry
func (e *AuditEvent) WithAudience(a intf.AuditAudience) *AuditEvent {
	e.Audience = a
	return e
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
	err := svc.record(ac, e, intf.AuditOutcomeSuccess)

	// Without a transaction, the action is already saved and can't be undone, so its entry mustn't fail it
	if err != nil && svc.tx == nil {
		logger.Errorf("auditService.Record(%q): entry lost: %v", e.Action, err)
		return nil
	}
	return err
}

func (svc *auditService) RecordDetached(ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome) error {
	// Skip if the audit log is disabled
	if config.ServerConfig.NoAudit {
		return nil
	}
	// tx will be nil if the database doesn't support transactions (e.g. SQLite3), and dbx() then falls back to the db
	return svc.db.WithTx(func(tx *persistence.DatabaseTx) error {
		return svc.withTx(tx).record(ac, e, outcome)
	})
}

func (svc *auditService) RecordThrottled(ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome) error {
	// Skip if the audit log is disabled, or the throttle holds the entry back
	if config.ServerConfig.NoAudit || svc.throttle != nil && ac != nil && e != nil && !svc.throttle.allow(ac.IP, e, outcome) {
		return nil
	}
	return svc.RecordDetached(ac, e, outcome)
}

func (svc *auditService) ResetThrottle() {
	if svc.throttle != nil {
		svc.throttle.reset()
	}
}

// withTx returns a copy of the service bound to the given transaction; nil means none
func (svc *auditService) withTx(tx *persistence.DatabaseTx) *auditService {
	c := *svc
	c.tx = tx
	return &c
}

// record inserts an entry using the service's executor
func (svc *auditService) record(ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome) error {
	// Make up an entry
	entry, err := newAuditEntry(svc.pluginID, ac, e, outcome, time.Now().UTC())
	if err != nil {
		logger.Errorf("auditService.record: %v", err)
		return err
	}

	// Persist it
	if err := persistence.ExecOne(stmtInsertAuditEntry(svc.dbx(), entry)); err != nil {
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

func (svc *auditService) ScrubUser(u *data.User) error {
	logger.Debugf("auditService.ScrubUser(%s)", &u.ID)
	err := scrubAuditUser(svc.dbx(), svc.db.JSONText, u)

	// Without a transaction, the user may be gone already, and the entries can't be put back anyway
	if err != nil && svc.tx == nil {
		logger.Errorf("auditService.ScrubUser(%s): personal data left in the audit log: %v", &u.ID, err)
		return nil
	}
	return err
}

// scrubAuditUser does the work of AuditService.ScrubUser() using the given executor. jsonText makes an expression
// extracting a key from a JSON column, which is database-specific
func scrubAuditUser(x persistence.DBX, jsonText func(col, key string) exp.LiteralExpression, u *data.User) error {
	// Strip the user's personal fields from the changes recorded about them
	var es []*data.AuditEntry
	if err := stmtSelectAuditUserChanges(x, &u.ID, jsonText).ScanStructs(&es); err != nil {
		return translateDBErrors("scrubAuditUser/ScanStructs", err)
	}
	for _, e := range es {
		d := e.ParsedDetails()
		if !d.ScrubChanges(auditPersonalFields...) {
			continue
		}
		details, err := d.Marshal()
		if err != nil {
			return err
		}
		if err := persistence.ExecOne(x.Update("cm_audit_log").Set(goqu.Record{"details": details}).Where(goqu.C("id").Eq(e.ID))); err != nil {
			return translateDBErrors("scrubAuditUser/Update", err)
		}
	}

	// Blank the names and IPs
	for _, q := range stmtsScrubAuditUser(x, u) {
		if _, err := q.Executor().Exec(); err != nil {
			return translateDBErrors("scrubAuditUser/Exec", err)
		}
	}
	return nil
}

// auditPersonalFields are the names of the user and domain user fields whose recorded changes hold personal data, and
// whose values ScrubUser() removes
var auditPersonalFields = []string{"customName", "email", "name", "remarks", "websiteUrl"}

// stmtSelectAuditUserChanges returns a statement selecting the audit entries about the user with the given ID that
// record field changes. jsonText makes an expression extracting a key from a JSON column, which is database-specific
func stmtSelectAuditUserChanges(x persistence.DBX, userID *uuid.UUID, jsonText func(col, key string) exp.LiteralExpression) *goqu.SelectDataset {
	return x.From("cm_audit_log").
		Where(
			goqu.C("object_type").Eq(intf.AuditObjectUser),
			goqu.C("object_id").Eq(userID),
			jsonText("details", "changes").IsNotNull())
}

// stmtsScrubAuditUser returns the statements removing the given user's name, email, and IPs from the audit log:
//   - the actor's name and IP of the entries the user made;
//   - the object's name of the entries about the user, along with the IP if it's the user's, that is, if they made the
//     request without being signed in (signing up, failing to sign in); one made by someone else keeps that party's IP;
//   - the object's name and IP of the entries about attempts made with the user's email when no account had it, which
//     are about no user ID
func stmtsScrubAuditUser(x persistence.DBX, u *data.User) []*goqu.UpdateDataset {
	isUser := goqu.C("object_type").Eq(intf.AuditObjectUser)
	res := []*goqu.UpdateDataset{
		x.Update("cm_audit_log").
			Set(goqu.Record{"actor_name": "", "ip": nil}).
			Where(goqu.C("actor_user_id").Eq(&u.ID)),
		x.Update("cm_audit_log").
			Set(goqu.Record{"object_name": ""}).
			Where(isUser, goqu.C("object_id").Eq(&u.ID)),
		x.Update("cm_audit_log").
			Set(goqu.Record{"ip": nil}).
			Where(isUser, goqu.C("object_id").Eq(&u.ID), goqu.C("actor_kind").Eq(string(intf.AuditActorAnonymous))),
	}
	if u.Email != "" {
		res = append(res,
			x.Update("cm_audit_log").
				Set(goqu.Record{"object_name": "", "ip": nil}).
				Where(
					isUser,
					goqu.C("object_id").IsNull(),
					goqu.Func("LOWER", goqu.C("object_name")).Eq(strings.ToLower(u.Email))))
	}
	return res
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
		add(auditObjectTables[intf.AuditObjectUser], e.ActorUserID)
		add(auditObjectTables[intf.AuditObjectDomain], e.DomainID)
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

// auditObjectTables maps the types of the objects the host knows to the tables holding them, each with an "id" primary
// key. A plugin's entry of one of these types is about the host's object as well. The table names are hard-coded here,
// apart from the services owning the tables: TestAuditObjectTables_exist checks them against the schema, so that a
// renamed table fails the test rather than quietly turning every such object into a deleted one in the audit log
var auditObjectTables = map[string]string{
	intf.AuditObjectComment: "cm_comments",
	intf.AuditObjectDomain:  "cm_domains",
	intf.AuditObjectPage:    "cm_domain_pages",
	intf.AuditObjectUser:    "cm_users",
	intf.AuditObjectWebhook: "cm_domain_webhooks",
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
	if f.CorrelationID != nil {
		q = q.Where(goqu.C("correlation_id").Eq(f.CorrelationID))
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
			goqu.And(goqu.C("object_type").Eq(intf.AuditObjectUser), goqu.C("object_id").Eq(f.SubjectID))))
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

// newAuditEntry validates the given event and turns it into an audit entry recorded at the given time
func newAuditEntry(pluginID string, ac *AuditContext, e *AuditEvent, outcome intf.AuditOutcome, now time.Time) (*data.AuditEntry, error) {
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
	case intf.AuditOutcomeSuccess, intf.AuditOutcomeDenied, intf.AuditOutcomeFailed:
	default:
		return nil, fmt.Errorf("%w: outcome %q", ErrInvalidAuditEvent, outcome)
	}

	// Validate audience
	audience := e.Audience
	switch audience {
	case "":
		audience = intf.AuditAudienceSuperuser
	case intf.AuditAudienceSuperuser, intf.AuditAudienceDomain, intf.AuditAudienceSelf:
	default:
		return nil, fmt.Errorf("%w: audience %q", ErrInvalidAuditEvent, audience)
	}
	if audience == intf.AuditAudienceDomain && e.DomainID == nil {
		return nil, fmt.Errorf("%w: audience %q without a domain", ErrInvalidAuditEvent, audience)
	}

	// Serialise the details, which always make a JSON object. Details too long are a plugin's error to deal with. The
	// host's own entry is never refused for its size, which would fail the action it records: its values are cut down
	// instead
	var details string
	var err error
	if pluginID != "" {
		if details, err = e.Details.Marshal(); err == nil && len(details) > data.MaxAuditDetailsLength {
			return nil, fmt.Errorf("%w: details are %d bytes long", ErrInvalidAuditEvent, len(details))
		}
	} else {
		details, err = e.Details.MarshalFit(data.MaxAuditDetailsLength)
	}
	if err != nil {
		return nil, fmt.Errorf("%w: details: %v", ErrInvalidAuditEvent, err)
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
		entry.ActorKind = intf.AuditActorSystem
	case ac.Actor.IsAnonymous():
		entry.ActorKind = intf.AuditActorAnonymous
	default:
		entry.ActorKind = intf.AuditActorUser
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
func AuditUserEvent(action string, u *data.User, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectUser,
		ObjectID:   &u.ID,
		ObjectName: auditUserName(u),
		Details:    details,
	}
}

// AuditMailEvent returns an event about the mail with the given ID having been sent to the user with the given ID,
// name, and email, optionally about the domain with the given ID. Only superusers may read it, whatever the mail is
// about. The recipient is named in the object's label alone, as the address the mail went to at the time, which is
// scrubbed along with the rest of their personal data once they're deleted; the details hold none of it
func AuditMailEvent(mailID string, recipientUserID, domainID *uuid.UUID, name, email string) *AuditEvent {
	return &AuditEvent{
		Action:     "mail.send",
		ObjectType: intf.AuditObjectUser,
		ObjectID:   recipientUserID,
		ObjectName: auditUserName(&data.User{Name: name, Email: email}),
		DomainID:   domainID,
		Details:    data.AuditDetails{"mail": mailID},
	}
}

// AuditDomainUserEvent returns an event about the given user's membership in the domain with the given ID, which the
// domain's owners may read as well
func AuditDomainUserEvent(action string, domainID *uuid.UUID, u *data.User, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectUser,
		ObjectID:   &u.ID,
		ObjectName: auditUserName(u),
		DomainID:   domainID,
		Audience:   intf.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditDomainEvent returns an event about the given domain, which its owners may read as well
func AuditDomainEvent(action string, d *data.Domain, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectDomain,
		ObjectID:   &d.ID,
		ObjectName: d.Host,
		DomainID:   &d.ID,
		Audience:   intf.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditPageEvent returns an event about the given page of the given domain, which the domain's owners may read as well
func AuditPageEvent(action string, d *data.Domain, p *data.DomainPage, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectPage,
		ObjectID:   &p.ID,
		ObjectName: d.Host + p.Path,
		DomainID:   &d.ID,
		Audience:   intf.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditCommentEvent returns an event about the given comment on the given page of the given domain, which the domain's
// owners may read as well
func AuditCommentEvent(action string, d *data.Domain, p *data.DomainPage, c *data.Comment, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectComment,
		ObjectID:   &c.ID,
		ObjectName: d.Host + p.Path,
		DomainID:   &d.ID,
		Audience:   intf.AuditAudienceDomain,
		Details:    details,
	}
}

// AuditWebhookEvent returns an event about the given webhook of the given domain, which the domain's owners may read as
// well
func AuditWebhookEvent(action string, d *data.Domain, w *data.DomainWebhook, details data.AuditDetails) *AuditEvent {
	return &AuditEvent{
		Action:     action,
		ObjectType: intf.AuditObjectWebhook,
		ObjectID:   &w.ID,
		ObjectName: w.DisplayName(),
		DomainID:   &d.ID,
		Audience:   intf.AuditAudienceDomain,
		Details:    details,
	}
}
