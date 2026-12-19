// Base Comentario interfaces
// WARNING: unstable API

package intf

import (
	"maps"
	"time"

	"github.com/google/uuid"
)

// DisplayableError represents an error that is supposed to be shown to the end user
type DisplayableError interface {
	error
	// Details of the error, if any
	Details() string
	// ID of the error, used to provide a localised message
	ID() string
	// StatusCode returns an HTTP status code to be returned with this error. Optional, when 0, defaults to 400 (Bad
	// Request)
	StatusCode() int
}

// Tx is a transaction
type Tx interface {
	// Commit the running transaction
	Commit() error
	// Rollback the running transaction
	Rollback() error
}

// User represents an authenticated or an anonymous user
type User struct {
	ID          uuid.UUID // Unique user ID
	Email       string    // Unique user email
	Name        string    // User's full name
	LangID      string    // User's interface language ID
	IsSuperuser bool      // Whether the user is a superuser
	Confirmed   bool      // Whether the user's email has been confirmed
	Banned      bool      // Whether the user is banned
	IsLocked    bool      // Whether the user is locked out
}

// Domain represents a Comentario domain
type Domain struct {
	ID         uuid.UUID // Unique record ID
	Name       string    // Domain display name
	Host       string    // Domain host
	IsHTTPS    bool      // Whether HTTPS should be used to resolve URLs on this domain (as opposed to HTTP)
	IsReadonly bool      // Whether the domain is readonly (no new comments are allowed)
}

// DomainPage represents a Comentario domain page
type DomainPage struct {
	ID         uuid.UUID // Unique record ID
	DomainID   uuid.UUID // ID of the domain
	Path       string    // Page path
	Title      string    // Page title
	IsReadonly bool      // Whether the page is readonly (no new comments are allowed)
}

// AttrValues is a key-indexed value map
type AttrValues = map[string]string

// AttrStore allows to store and retrieve attributes consisting of a string key and a string value
type AttrStore interface {
	// FindByAttrValue finds and returns owner IDs that have the given attribute key-value pair
	FindByAttrValue(key, value string) ([]uuid.UUID, error)
	// GetAll returns all attributes of an owner with the given ID
	GetAll(ownerID *uuid.UUID) (AttrValues, error)
	// Set given attribute values for the given owner by key, leaving every other attribute of the owner as it is. An
	// empty value removes the attribute
	Set(ownerID *uuid.UUID, attrs AttrValues) error
}

// KVStore is a named, plugin-scoped store of string values with an optional expiry. Stores are identified by their
// name and created on first write. The entries of a store are independent of those of every other store, and of those
// of every other plugin
type KVStore interface {
	// Add stores the value under the given key with the store's default lifetime, unless a live entry with that key
	// already exists, and returns whether it was stored. The check and the insertion are atomic; of any number of
	// concurrent calls with the same key, exactly one returns true
	Add(key, value string) (bool, error)
	// AddTTL is Add with a lifetime of its own: a positive ttl expires the entry once it has elapsed, zero or less
	// makes it permanent
	AddTTL(key, value string, ttl time.Duration) (bool, error)
	// Clear removes every entry from the store, keeping the store itself
	Clear() error
	// Delete removes the entry with the given key, if there is one
	Delete(key string) error
	// Drop removes the store itself, and with it every entry in it. A store that doesn't exist isn't an error, and the
	// handle stays usable either way: storing an entry through it afterwards creates the store anew
	Drop() error
	// Get returns the value of the live entry with the given key, and whether such an entry was found. An expired
	// entry is reported as absent, whether or not it has been purged yet
	Get(key string) (string, bool, error)
	// GetAll returns all live entries whose key starts with the given prefix, keyed by the full (non-stripped) key. An
	// empty prefix matches every entry
	GetAll(prefix string) (AttrValues, error)
	// Set stores the value under the given key with the store's default lifetime, replacing any existing entry
	Set(key, value string) error
	// SetTTL is Set with a lifetime of its own: a positive ttl expires the entry once it has elapsed, zero or less
	// makes it permanent
	SetTTL(key, value string, ttl time.Duration) error
}

// UserStore allows to retrieve Comentario users
type UserStore interface {
	// FindUserByID finds and returns a user by the given user ID. If no user found with that ID, returns (nil, nil)
	FindUserByID(id *uuid.UUID) (*User, error)
}

// DomainStore allows to retrieve and delete Comentario domains
type DomainStore interface {
	// Delete deletes the domain with the given ID, along with everything that belongs to it (its pages, comments etc).
	// Domain deletion events are fired, with no actor, and a handler refusing it fails the call. Nothing is recorded in
	// the audit log on the caller's behalf. Deleting a domain that doesn't exist is no error
	Delete(id *uuid.UUID) error
	// FindAllByOwnerID finds and returns all domains owned by a user with the given ID
	FindAllByOwnerID(id *uuid.UUID) ([]*Domain, error)
	// FindDomainByHost finds and returns a domain by the given host. If no domain found, returns (nil, nil)
	FindDomainByHost(host string) (*Domain, error)
	// FindDomainByID finds and returns a domain by the given ID. If no domain found, returns (nil, nil)
	FindDomainByID(id *uuid.UUID) (*Domain, error)
	// ListIDs returns the IDs of up to limit existing domains, in ascending order, starting after the given ID (nil
	// means from the beginning). A caller going through all domains passes the last ID of each page as after for the
	// next, until a page comes back shorter than limit
	ListIDs(after *uuid.UUID, limit int) ([]uuid.UUID, error)
	// ListOwnerIDs finds and returns the IDs of all users owning the domain with the given ID (the reverse of
	// FindAllByOwnerID)
	ListOwnerIDs(domainID *uuid.UUID) ([]uuid.UUID, error)
}

// StatsStore allows to retrieve Comentario statistics
type StatsStore interface {
	// GetPageViewCount returns total number of page views for the given domain over the given period
	GetPageViewCount(domainID *uuid.UUID, from, to time.Time) (int64, error)
}

// Decoder allows for unmarshalling configuration into a user-defined structure
type Decoder interface {
	Decode(target any) error
}

// MsgParams holds the parameters of a message by name, each referred to in the translation as "{{ .Name }}"
type MsgParams = map[string]any

// Msg is a translatable message
type Msg struct {
	ID     string    // Message ID as it appears in the plugin's own i18n file
	Params MsgParams // Message parameters by name; nil for a message that takes none
}

// NewMsg returns a Msg with the given ID
func NewMsg(id string) *Msg {
	return &Msg{ID: id}
}

// WithParams returns a copy of the message with the given parameters added, as alternating name/value pairs:
//
//	NewMsg("promoteDomain").WithParams("Host", domain.Host, "On", date)
//
// which the message refers to as "{{ .Host }}" and "{{ .On }}". An odd number of pairs, or a name that isn't a string,
// is a programming error and the pair is dropped: what the message says in its place is "<no value>", the same as for a
// name the translation doesn't use. The receiver is left alone, so a message kept around as a template can be given
// parameters more than once
func (m *Msg) WithParams(nameValuePairs ...any) *Msg {
	if m == nil || len(nameValuePairs) == 0 {
		return m
	}

	// Extend the existing params with the new ones, copying over what's there already
	params := make(MsgParams, len(m.Params)+len(nameValuePairs)/2)
	maps.Copy(params, m.Params)
	for i := 0; i+1 < len(nameValuePairs); i += 2 {
		if name, ok := nameValuePairs[i].(string); ok {
			params[name] = nameValuePairs[i+1]
		}
	}
	return &Msg{ID: m.ID, Params: params}
}

// Mail is an email to a single user, stated as message IDs rather than as text: the plugin says what is to be said,
// and the host translates it in the recipient's language and renders it with the layout, branding and subject prefix
// of its own emails
type Mail struct {
	Recipient  *User       // User the mail goes to, which supplies the address, the name to greet and the language
	Subject    *Msg        // Subject line
	Paragraphs []*Msg      // Body of the mail, one paragraph per message
	Action     *MailAction // Optional call to action, rendered as a button below the body
	Reason     *Msg        // Footer line saying why this user is receiving this mail

	// The mail's entry in the audit log, which records whether it went out (readable by superusers only)
	DomainID      *uuid.UUID // Optional domain the mail is about, to file the entry under
	CorrelationID *uuid.UUID // Optional ID tying the entry to the action the mail follows, such as AuditLog.CorrelationID(); nil for one of its own
}

// MailAction is the button at the end of a Mail, and the URL it leads to
type MailAction struct {
	Label *Msg   // Button label
	URL   string // Absolute URL the button leads to
}

// Mailer allows a plugin to send an email to a user. Mailer is transactionless by design: an email cannot be taken
// back, so it may only follow a change that is already final. Whether the mailer is operational is deliberately not
// askable and shouldn't influence any flow it's a part of
type Mailer interface {
	// Send renders the given mail in the recipient's language and sends it out, recording in the audit log whether
	// it went out (see Mail)
	Send(m *Mail) error
}

// AuditAudience denotes who may read an audit entry
type AuditAudience string

//goland:noinspection GoUnusedConst
const (
	AuditAudienceSuperuser AuditAudience = "superuser" // Superusers only
	AuditAudienceDomain    AuditAudience = "domain"    // Superusers and the owners of the entry's domain
	AuditAudienceSelf      AuditAudience = "self"      // Superusers and the user the entry is about
)

// AuditOutcome is the outcome of an audited action. It's always about the action the entry names, not about whatever
// caused it: an account locked after too many failed sign-ins is a successful user.lock. An action that was not carried
// out is denied when a rule refused it, however valid the request (a banned, locked or unconfirmed user, sign-ups being
// disabled), and failed when the request itself didn't hold up or couldn't be carried through (a wrong password, an
// unknown user, an identity provider error)
type AuditOutcome string

//goland:noinspection GoUnusedConst
const (
	AuditOutcomeSuccess AuditOutcome = "success" // The action took place
	AuditOutcomeDenied  AuditOutcome = "denied"  // The action was refused by a rule or permission
	AuditOutcomeFailed  AuditOutcome = "failed"  // The action was attempted, but failed
)

// AuditActorKind is the kind of the party who performed an audited action
type AuditActorKind string

//goland:noinspection GoUnusedConst
const (
	AuditActorUser      AuditActorKind = "user"      // A signed-in user
	AuditActorSystem    AuditActorKind = "system"    // The server or the plugin itself, with no user behind it
	AuditActorAnonymous AuditActorKind = "anonymous" // An unauthenticated requester
)

// Object types the host knows. An entry of one of these types is about the host's object, whoever records it: the host
// names the object and tells whether it still exists. A plugin's own types are named like an action
//
//goland:noinspection GoUnusedConst
const (
	AuditObjectComment = "comment" // A comment
	AuditObjectConfig  = "config"  // The instance's dynamic configuration
	AuditObjectDomain  = "domain"  // A domain
	AuditObjectPage    = "page"    // A domain page
	AuditObjectUser    = "user"    // A user
	AuditObjectWebhook = "webhook" // A domain webhook
)

// AuditEvent describes an action a plugin records in the audit log. The plugin it's recorded for is always the one the
// AuditLog belongs to, which the event has no way to change
type AuditEvent struct {
	Action        string        // Dotted action name, unique within the plugin, such as "paint.change": dot-separated segments, each one a lowercase letter followed by letters and digits
	ObjectType    string        // Type of the object acted on: one of the AuditObject* constants, or a type of the plugin's own
	ObjectID      *uuid.UUID    // Optional ID of the object acted on
	ObjectName    string        // Optional snapshot label of the object; the host fills it in for a user or a domain it finds by ObjectID
	DomainID      *uuid.UUID    // Optional domain the entry belongs to, which makes it visible to its owners with AuditAudienceDomain
	Audience      AuditAudience // Who may read the entry; empty means AuditAudienceSuperuser
	Msg           *Msg          // What happened, as a message ID in the plugin's own messages, with its params; nil for one derived from Action ("paint.change" becomes "auditPaintChange")
	Details       any           // Optional anything else, which must marshal into a JSON object. Its keys can't repeat those of Msg's params, which are stored alongside them; the two together are limited to 64 KiB of JSON, and an event exceeding that is refused. No user's personal data should be put here
	ActorUserID   *uuid.UUID    // Optional ID of the user the plugin acts for (an event's Actor(), its API's principal), which must exist
	IP            string        // Requester IP when serving a request; the host masks it as configured
	CorrelationID *uuid.UUID    // Optional ID tying the entry to the host's entries of the same request, such as an event's CorrelationID(); nil for the AuditLog's own
}

// AuditEntry is an entry of the audit log, as listed by AuditLog.List()
type AuditEntry struct {
	ID          uuid.UUID      // Unique entry ID
	CreatedTime time.Time      // When the entry was recorded
	PluginID    string         // ID of the plugin that recorded the entry; empty for the host
	Action      string         // Dotted action name
	Outcome     AuditOutcome   // Outcome of the action
	ActorKind   AuditActorKind // Kind of the actor
	ActorUserID *uuid.UUID     // ID of the acting user, if it was a user
	ActorName   string         // Snapshot of the actor's name and email
	ObjectType  string         // Type of the object acted on
	ObjectID    *uuid.UUID     // ID of the object acted on, if any
	ObjectName  string         // Snapshot label of the object
	DomainID    *uuid.UUID     // ID of the domain the entry belongs to, if any
	Audience    AuditAudience  // Who may read the entry
	MsgID       string         // ID of the message describing the entry, not namespaced
	Details     map[string]any // Message parameters, field changes, and anything else recorded; nil if there are none
}

// AuditFilter selects the audit entries AuditLog.List() returns. A zero value selects all the plugin may see
type AuditFilter struct {
	PluginID    *string      // nil for the entries of both the plugin and the host, the plugin's own ID for its own only, an empty string for the host's only. Any other ID is an error
	Action      string       // Action name, or its beginning ending with a dot ("paint." for paint.*); empty for any
	ActorUserID *uuid.UUID   // ID of the acting user
	ObjectType  string       // Type of the object acted on
	ObjectID    *uuid.UUID   // ID of the object acted on
	DomainID    *uuid.UUID   // ID of the domain the entries belong to
	Outcome     AuditOutcome // Outcome of the action; empty for any
	From        *time.Time   // Earliest time of the entries, inclusive
	To          *time.Time   // Latest time of the entries, exclusive
	Before      string       // Opaque cursor returned by the previous List() for the next page; empty for the first page
}

// AuditLog records a plugin's entries in the host's audit log, and lists them along with the host's own. Entries
// recorded through one AuditLog share a correlation ID, unless an event names its own CorrelationID
type AuditLog interface {
	// Record adds an entry about a successful action in the transaction the log was obtained with, so that the entry
	// is committed or rolled back along with the change it describes. Without a transaction (none given, or the
	// database doesn't support them), the change can't be undone, so a failure to store the entry is logged by the host
	// and nil returned. Does nothing if the audit log is disabled
	Record(e *AuditEvent) error
	// RecordDetached adds an entry with the given outcome in a transaction of its own, which is committed at once.
	// Meant for an outcome the caller's transaction won't keep, such as a refused or failed attempt. Does nothing if
	// the audit log is disabled
	RecordDetached(e *AuditEvent, outcome AuditOutcome) error
	// List returns a page of the plugin's own and the host's entries matching the filter, newest first, and an opaque
	// cursor to pass as AuditFilter.Before for the next page, which is empty once there are no more. The list is always
	// scoped to the plugin's and host's entries only
	List(f *AuditFilter) ([]*AuditEntry, string, error)
	// CorrelationID returns the ID shared by the entries recorded through the log that name none of their own
	CorrelationID() uuid.UUID
}
