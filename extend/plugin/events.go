// Events used to interact with plugins.
// WARNING: unstable API

package plugin

import (
	"strings"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
)

// UserPayload is implemented by events carrying a user
type UserPayload interface {
	// User payload
	User() *intf.User
	// SetUser updates the user payload
	SetUser(*intf.User)
}

// DomainPayload is implemented by events carrying a domain
type DomainPayload interface {
	// Domain payload
	Domain() *intf.Domain
	// SetDomain updates the domain payload
	SetDomain(*intf.Domain)
}

// DomainPagePayload is implemented by events carrying a domain page
type DomainPagePayload interface {
	// DomainPage payload
	DomainPage() *intf.DomainPage
	// SetDomainPage updates the DomainPage payload
	SetDomainPage(*intf.DomainPage)
}

// ActorPayload is implemented by events that know the user who initiated the action, as opposed to the user or the
// object the action is about, and the request the action was initiated with
type ActorPayload interface {
	// Actor returns the user who initiated the action, or nil if no user did: a background task, a command-line
	// operation, or a code path that doesn't know who the caller is
	Actor() *intf.User
	// SetActor updates the acting user
	SetActor(*intf.User)
	// CorrelationID returns the correlation ID of the request the action was initiated with, which the host's audit
	// log entries of the request share; nil if there's no request. A plugin recording an entry about the action is to
	// pass it on as intf.AuditEvent's CorrelationID
	CorrelationID() *uuid.UUID
	// SetCorrelationID updates the correlation ID
	SetCorrelationID(*uuid.UUID)
}

//----------------------------------------------------------------------------------------------------------------------

// ActorEvent is an event that carries the acting user and the request's correlation ID, which implements ActorPayload
type ActorEvent struct {
	actor *intf.User
	crid  *uuid.UUID
}

func (e *ActorEvent) Actor() *intf.User {
	return e.actor
}

func (e *ActorEvent) SetActor(u *intf.User) {
	e.actor = u
}

func (e *ActorEvent) CorrelationID() *uuid.UUID {
	return e.crid
}

func (e *ActorEvent) SetCorrelationID(id *uuid.UUID) {
	e.crid = id
}

//----------------------------------------------------------------------------------------------------------------------

// AttrKeySeparator separates a plugin's ID from the key of an attribute belonging to that plugin, the way the host
// stores it. The plugin's own attribute stores hide the prefix, but the attribute edit events carry keys as stored
const AttrKeySeparator = "/"

// AttrChange is a change to a single attribute
type AttrChange struct {
	Key      string // Attribute key as stored, that is, a plugin's attribute is prefixed with its ID and AttrKeySeparator
	OldValue string // Value before the change, empty if the attribute didn't exist
	NewValue string // Value after the change, empty if the attribute is being removed
}

// AttrsUpdatePayload is implemented by events carrying changes to attributes
type AttrsUpdatePayload interface {
	// AttrChanges returns all the changes the event carries
	AttrChanges() []AttrChange
	// SetAttrChanges updates the changes the event carries
	SetAttrChanges([]AttrChange)
	// PluginAttrChanges returns only the changes to the attributes scoped to the plugin with the given ID, with the
	// keys stripped of the plugin's prefix, the way its own attribute stores present them
	PluginAttrChanges(pluginID string) []AttrChange
}

// AttrsUpdateEvent is a base event type for events fired on a direct edit of attributes, which implements ActorPayload
// and AttrsUpdatePayload. Such an edit is only ever made by a superuser, the event's actor, as a manual intervention
// that bypasses whatever normally maintains the attributes; every change the event carries is an actual change
type AttrsUpdateEvent struct {
	ActorEvent
	changes []AttrChange
}

func (e *AttrsUpdateEvent) AttrChanges() []AttrChange {
	return e.changes
}

func (e *AttrsUpdateEvent) SetAttrChanges(cc []AttrChange) {
	e.changes = cc
}

func (e *AttrsUpdateEvent) PluginAttrChanges(pluginID string) []AttrChange {
	var r []AttrChange
	prefix := pluginID + AttrKeySeparator
	for _, c := range e.changes {
		if key, ok := strings.CutPrefix(c.Key, prefix); ok {
			c.Key = key
			r = append(r, c)
		}
	}
	return r
}

//----------------------------------------------------------------------------------------------------------------------

// ActivateEvent signals the plugin Comentario has readied all resources and is about to start serving the API.
// The plugin may want to start background processes that make use of resources such as database.
type ActivateEvent struct{}

// ShutdownEvent notifies the plugin it has to shut down, by e.g. freeing up resources, closing files etc. Fired when
// the server is about to shut down
type ShutdownEvent struct{}

//----------------------------------------------------------------------------------------------------------------------

// UserEvent is an event related to user, which implements UserPayload
type UserEvent struct {
	user *intf.User
}

func (e *UserEvent) User() *intf.User {
	return e.user
}

func (e *UserEvent) SetUser(u *intf.User) {
	e.user = u
}

//----------------------------------------------------------------------------------------------------------------------

// UserBeforeCreateEvent is fired before user creation
type UserBeforeCreateEvent struct {
	UserEvent
}

// UserAfterCreateEvent is fired after user creation
type UserAfterCreateEvent struct {
	UserEvent
}

// UserUpdateEvent is a base event type for events fired on updating a user
type UserUpdateEvent struct {
	UserEvent
}

// UserBeforeUpdateEvent is fired before updating a user
type UserBeforeUpdateEvent struct {
	UserUpdateEvent
}

// UserAfterUpdateEvent is fired after updating a user
type UserAfterUpdateEvent struct {
	UserUpdateEvent
}

// UserBeforeDeleteEvent is fired before user deletion
type UserBeforeDeleteEvent struct {
	UserEvent
}

// UserAfterDeleteEvent is fired after user deletion
type UserAfterDeleteEvent struct {
	UserEvent
}

// UserBanStatusEvent is fired when a user gets banned or unbanned. Its actor is the user who did that
type UserBanStatusEvent struct {
	UserUpdateEvent
	ActorEvent
}

// UserBecomesOwnerEvent is fired when a user is about to become an owner of a domain, that is, receives the Owner role
// (e.g., registers a new domain)
type UserBecomesOwnerEvent struct {
	UserUpdateEvent
	DomainEvent
	ActorEvent
	CountOwnedDomains int  // Number of domains the user already owns
	IsNewDomain       bool // Whether the user is becoming an owner by creating the domain, as opposed to being added to an existing one
}

// UserLosesOwnerEvent is fired when a user is about to lose the Owner role on a domain, either by having the role
// revoked or by being unlinked from the domain altogether (a functional opposite of UserBecomesOwnerEvent)
type UserLosesOwnerEvent struct {
	UserUpdateEvent
	DomainEvent
	ActorEvent
}

// UserConfirmedEvent is fired when a user confirms their email
type UserConfirmedEvent struct {
	UserUpdateEvent
}

// UserLoginLockedStatusEvent is fired when a user's LastLogin or Locked status gets changed
type UserLoginLockedStatusEvent struct {
	UserUpdateEvent
}

// UserMadeSuperuserEvent is fired when a user is made a superuser using a command-line option (or equivalent)
type UserMadeSuperuserEvent struct {
	UserUpdateEvent
}

//----------------------------------------------------------------------------------------------------------------------

// DomainEvent is an event related to domain, which implements DomainPayload
type DomainEvent struct {
	d *intf.Domain
}

func (e *DomainEvent) Domain() *intf.Domain {
	return e.d
}

func (e *DomainEvent) SetDomain(d *intf.Domain) {
	e.d = d
}

//----------------------------------------------------------------------------------------------------------------------

// DomainBeforeCreateEvent is fired before domain creation
type DomainBeforeCreateEvent struct {
	DomainEvent
}

// DomainAfterCreateEvent is fired after domain creation
type DomainAfterCreateEvent struct {
	DomainEvent
}

// DomainBeforeUpdateEvent is fired before updating a domain
type DomainBeforeUpdateEvent struct {
	DomainEvent
}

// DomainAfterUpdateEvent is fired after updating a domain
type DomainAfterUpdateEvent struct {
	DomainEvent
}

// DomainBeforeDeleteEvent is fired before domain deletion. Returning an error from its handler prevents the deletion
type DomainBeforeDeleteEvent struct {
	DomainEvent
	ActorEvent
}

// DomainAfterDeleteEvent is fired after domain deletion
type DomainAfterDeleteEvent struct {
	DomainEvent
	ActorEvent
}

//----------------------------------------------------------------------------------------------------------------------

// DomainPageEvent is an event related to domain page, which implements DomainPayload
type DomainPageEvent struct {
	DomainEvent
	p *intf.DomainPage
}

func (e *DomainPageEvent) DomainPage() *intf.DomainPage {
	return e.p
}

func (e *DomainPageEvent) SetDomainPage(p *intf.DomainPage) {
	e.p = p
}

//----------------------------------------------------------------------------------------------------------------------

// NotificationSeverity denotes how a Notification is to be presented to the end user
type NotificationSeverity string

const (
	NotificationInfo    NotificationSeverity = "info"    // A neutral piece of information about the current state
	NotificationWarning NotificationSeverity = "warning" // Something the user will want to act upon
	NotificationError   NotificationSeverity = "error"   // Something is broken or refused
)

// Notification is a message to be conveyed to the end user, on top of (and, unlike an error returned from an event
// handler, without preventing) whatever the operation was going to do anyway
type Notification struct {
	Severity NotificationSeverity // How the message is to be presented
	ID       string               // ID of the message, used to provide a localised text. See NotificationCollector for how it's namespaced
	Details  string               // Details of the notification, if any
}

// NotificationCollector is implemented by events that allow notifications to be passed on to the end user. Both the
// host and a plugin can add them, and the message ID says whose message it is: the host's own messages carry a bare
// ID, while a plugin's are namespaced with its ID, the same way the plugin's messages are registered
type NotificationCollector interface {
	// AddNotification adds a notification of the given severity, with the given message ID and optional details
	AddNotification(severity NotificationSeverity, id, details string)
	// SetNotificationNamespace sets the namespace prepended to the ID of every notification added afterwards. Only to
	// be called by the host: it sets the plugin's namespace before handing the event over to it, and clears it
	// afterwards, an empty namespace meaning the notification is the host's own
	SetNotificationNamespace(ns string)
	// Notifications returns all notifications added to the event, in the order they were added
	Notifications() []Notification
}

// NotificationEvent is a base event type for events that collect notifications, which implements
// NotificationCollector
type NotificationEvent struct {
	ns string         // Namespace to prepend to the ID of an added notification; empty for the host's own messages
	nn []Notification // Notifications added so far
}

func (e *NotificationEvent) AddNotification(severity NotificationSeverity, id, details string) {
	e.nn = append(e.nn, Notification{Severity: severity, ID: e.ns + id, Details: details})
}

func (e *NotificationEvent) SetNotificationNamespace(ns string) {
	e.ns = ns
}

func (e *NotificationEvent) Notifications() []Notification {
	return e.nn
}

//----------------------------------------------------------------------------------------------------------------------

// UserBeforeAttrsUpdateEvent is fired before a superuser's direct edit of a user's attributes is applied. A plugin
// objects to the edit by adding a notification, after which the host applies nothing but shows the notifications to
// the superuser, who may still choose to apply the edit regardless: the event is then fired again, and whatever the
// plugin adds that time doesn't stop the edit. Returning an error refuses the edit outright, which is best reserved for
// failures: the edit exists for the cases where nothing else works
type UserBeforeAttrsUpdateEvent struct {
	UserEvent
	AttrsUpdateEvent
	NotificationEvent
}

// UserAfterAttrsUpdateEvent is fired after a superuser's direct edit of a user's attributes has been applied, within
// the same transaction, letting a plugin bring the state it derives from the attributes in line with them
type UserAfterAttrsUpdateEvent struct {
	UserEvent
	AttrsUpdateEvent
}

// DomainBeforeAttrsUpdateEvent is like UserBeforeAttrsUpdateEvent, but about a domain's attributes
type DomainBeforeAttrsUpdateEvent struct {
	DomainEvent
	AttrsUpdateEvent
	NotificationEvent
}

// DomainAfterAttrsUpdateEvent is like UserAfterAttrsUpdateEvent, but about a domain's attributes
type DomainAfterAttrsUpdateEvent struct {
	DomainEvent
	AttrsUpdateEvent
}

//----------------------------------------------------------------------------------------------------------------------

// DomainBeforeEmbedCommentListEvent is fired before serving an embedded comment list. A plugin can refuse to serve the
// list by returning an error, or let it be served while telling the visitor something by calling AddNotification().
// A refused request isn't counted as a page view: a view is registered only once the list has been served
type DomainBeforeEmbedCommentListEvent struct {
	DomainPageEvent
	NotificationEvent
}

//----------------------------------------------------------------------------------------------------------------------

// TxCommittedEvent is fired after a database transaction has been successfully committed, carrying every event that was
// fired within that transaction. It provides no transaction on purpose: the absence is the contract, marking this the
// place for irreversible outward-facing actions (calling a payment provider, sending a mail), which must not happen
// before the change they follow up on is final. Any database work needs a transaction of the plugin's own
type TxCommittedEvent struct {
	Events []any // Events fired within the committed transaction, in the order they were fired
}
