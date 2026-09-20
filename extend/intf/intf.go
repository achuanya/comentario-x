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
	// Set given attribute values for the given owner by key
	Set(ownerID *uuid.UUID, attrs AttrValues) error
	// SetAll sets the owner's attributes to the new values. This is similar to Set(), but it will also remove any
	// attributes not present in attrs
	SetAll(ownerID *uuid.UUID, attrs AttrValues) error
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

// DomainStore allows to retrieve Comentario domains
type DomainStore interface {
	// FindAllByOwnerID finds and returns all domains owned by a user with the given ID
	FindAllByOwnerID(id *uuid.UUID) ([]*Domain, error)
	// FindDomainByHost finds and returns a domain by the given host. If no domain found, returns (nil, nil)
	FindDomainByHost(host string) (*Domain, error)
	// FindDomainByID finds and returns a domain by the given ID. If no domain found, returns (nil, nil)
	FindDomainByID(id *uuid.UUID) (*Domain, error)
	// ListAll returns all existing domains
	ListAll() ([]*Domain, error)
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
	// Send renders the given mail in the recipient's language and sends it out
	Send(m *Mail) error
}
