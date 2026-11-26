package plugin

import (
	"net/http"
	"time"

	"gitlab.com/comentario/comentario/extend/intf"
)

// Logger represents a logger provided to plugins
type Logger interface {
	// Error logs a error message
	Error(args ...any)
	// Errorf logs a formatted error message
	Errorf(format string, args ...any)
	// Warning logs a warning message
	Warning(args ...any)
	// Warningf logs a formatted warning message
	Warningf(format string, args ...any)
	// Info logs a info message
	Info(args ...any)
	// Infof logs a formatted info message
	Infof(format string, args ...any)
	// Debug logs a debug message
	Debug(args ...any)
	// Debugf logs a formatted debug message
	Debugf(format string, args ...any)
}

// HostApp represents the host application, which hosts plugins
type HostApp interface {
	// AuditLog returns the audit log, which records entries on behalf of the plugin in the given transaction. tx may be
	// nil when there's none, because the database supports no transactions or for RecordDetached() and List() alone:
	// Record() then writes its entry straight away
	AuditLog(tx intf.Tx) intf.AuditLog
	// AuthenticateBySessionCookie authenticates a principal given a session cookie value
	AuthenticateBySessionCookie(value string) (*intf.User, error)
	// Config is the host configuration
	Config() *HostConfig
	// CreateLogger creates and returns a logger used for logging plugin messages
	CreateLogger(module string) Logger
	// CreateTx creates and returns a new database transaction if it's supported by the database. On failure the
	// returned Tx is nil, so a caller that got an error never needs to roll anything back
	CreateTx() (intf.Tx, error)
	// DomainAttrStore returns an instance of the domain attributes store for the plugin
	DomainAttrStore(tx intf.Tx) intf.AttrStore
	// DomainStore returns an instance of the domain store
	DomainStore(tx intf.Tx) intf.DomainStore
	// KVStore returns the plugin's key-value store with the given name, creating it if the plugin has none by that
	// name yet. The name identifies the store within the plugin and may consist of alphanumerics, underscores, dots
	// and dashes, starting with an alphanumeric; a plugin can have any number of stores, and never sees those of
	// another plugin. defaultTTL is the lifetime Add() and Set() store entries with: zero or less means entries stored
	// through them never expire. A name that doesn't validate isn't reported here, but by every method of the returned
	// store
	KVStore(tx intf.Tx, name string, defaultTTL time.Duration) intf.KVStore
	// Mailer returns the host mailer, which emails users on the plugin's behalf
	Mailer() intf.Mailer
	// StatsStore returns an instance of the statistics store
	StatsStore(tx intf.Tx) intf.StatsStore
	// UILangFor returns the interface language to use for a URL into the UI: the given one if the frontend is available
	// in it, the host's default otherwise
	UILangFor(langID string) string
	// UserAttrStore returns an instance of the user attributes store for the plugin
	UserAttrStore(tx intf.Tx) intf.AttrStore
	// UserStore returns an instance of the user store
	UserStore(tx intf.Tx) intf.UserStore
}

// UIResource describes a UI resource required by the plugin. Language is optional and is intended for a resource that
// comes in a language-specific variant (such as a localised UI bundle); empty Language means the resource is
// language-neutral and is served in every language. The host serves the variant matching the user's language, falling
// back to the default UI language ("en") when the plugin has none for it
type UIResource struct {
	Type     string // Resource type
	URL      string // Resource URL, relative to "<base_path>/<plugin_path>"
	Rel      string // Relationship to the host document
	Language string // Optional language tag of the resource
}

// UIPlugLocation denotes a plug's location in the UI. A location that names a context has the host set that context's
// fields as properties on every element it creates there (for instance, the domainId property for DomainPlugContext, or
// userId for UserPlugContext), before the element is attached, and update them in place whenever the context changes.
// See the frontend's plugs.ts for the context types.
//
// A sidebar.* plug is a Control Center page, at "manage/plugin/<plugin_path>/<path>", that is listed in the Control
// Center's sidebar, in the section the location names. Its Label is the item's text and its Icon the item's icon, the
// only one visible while the sidebar is collapsed. A section lists the host's own items first, then the plugs in plugin
// load order (by plugin file name), and each plugin's plugs in the order they're declared in.
//
// A domain.page plug is a page in a domain's part of the Control Center, at
// "manage/domains/<domain_id>/plugin/<plugin_path>/<path>", open to a user who can manage the domain, as the host's own
// domain pages (webhooks, activity...) are. A user.page plug is a page of a user's, next to the user's properties page,
// at "manage/users/<user_id>/plugin/<plugin_path>/<path>", open to a superuser only, as the host's own user pages are.
// Either one with a Label is also reached by a button among the buttons of the domain's or the user's properties page,
// below the host's own, with the Label as its text and the Icon beside it, ordered as a sidebar section's plugs are
type UIPlugLocation string

//goland:noinspection GoUnusedConst
const (
	UIPlugLocationSidebarMain           UIPlugLocation = "sidebar.main"             // A Control Center page listed in the sidebar's main section, below "Domains". Requires Path and Label
	UIPlugLocationSidebarAdmin          UIPlugLocation = "sidebar.admin"            // A Control Center page listed in the sidebar's "Administration" section (only shown to a superuser). Requires Path and Label
	UIPlugLocationSidebarAccount        UIPlugLocation = "sidebar.account"          // A Control Center page listed in the sidebar's "Account" section, below the profile. Requires Path and Label
	UIPlugLocationNavbarMenu            UIPlugLocation = "navbar.menu"              // Top menu bar ("navbar") menu
	UIPlugLocationFooterMenu            UIPlugLocation = "footer.menu"              // Page footer menu
	UIPlugLocationUserProfile           UIPlugLocation = "profile"                  // User profile page
	UIPlugLocationAccountDelete         UIPlugLocation = "profile.delete"           // In the profile's "Danger zone", next to the "Delete my account" button
	UIPlugLocationDomainListItemBadges  UIPlugLocation = "domain.list.item.badges"  // Inline, next to a domain's role badge in the domain list. Context: DomainPlugContext
	UIPlugLocationDomainListItemDetails UIPlugLocation = "domain.list.item.details" // In the main space of a domain list item, below its host and name. Context: DomainPlugContext
	UIPlugLocationDomainDetailsHeader   UIPlugLocation = "domain.details.header"    // On the domain's detail page, below the heading, each plug a full-width block of its own. Context: DomainPlugContext
	UIPlugLocationDomainDetailsButtons  UIPlugLocation = "domain.details.buttons"   // On the domain's detail page, below the domain management buttons (only shown to a user who can manage the domain). Context: DomainPlugContext
	UIPlugLocationDomainPage            UIPlugLocation = "domain.page"              // A page in a domain's part of the Control Center (see above). Requires Path. Context: DomainPlugContext
	UIPlugLocationUserPage              UIPlugLocation = "user.page"                // A page of a user's, next to the user's properties page (see above). Requires Path. Context: UserPlugContext
	UIPlugLocationUserDetails           UIPlugLocation = "user.details"             // On a user's properties page (only shown to a superuser), in the main column below the user's details and attributes. Context: UserPlugContext
)

// UIIcon is a monochrome icon given as SVG path data, which the host draws in the current text colour at the size of
// its own icons. Any FontAwesome icon fits: its view box size and path data are the first and the last elements of the
// icon's definition
// Warning: Unstable API
type UIIcon struct {
	Width  int    // Width of the path's view box
	Height int    // Height of the path's view box
	Path   string // SVG path data (the "d" attribute)
}

// UIPlug specifies a UI plug, i.e. a visual element that gets injected in the frontend
// Warning: Unstable API
type UIPlug struct {
	Location     UIPlugLocation // Where to plug the specified component
	Label        *intf.Msg      // Optional plug label, which the host translates in the user's language. nil for a plug in a location that renders no label
	Icon         *UIIcon        // Optional plug icon, for a location that renders one (sidebar.*). nil means the host's generic plugin icon
	ComponentTag string         // HTML tag of the component to plug
	Path         string         // Optional path the plug's component will be available at. Only required for "standalone" components available on a path
}

// UILogo replaces the host's logo in the Administration UI (the navbar, the footer and the Control Center sidebar). The
// URLs are relative to "<base_path>/<plugin_path>", which means they're served by the plugin's StaticHandler. Each
// image is scaled to fit the host's logo box, keeping its aspect ratio: 4:1 for the logo, square for the icon. At most
// one plugin may replace the logo: loading a second one that does is an error
// Warning: Unstable API
type UILogo struct {
	URL     string    // URL of the full logo (the navbar, the footer, the expanded sidebar). Mandatory
	IconURL string    // Optional URL of the square icon shown in the collapsed sidebar; empty keeps the host's own icon
	Alt     *intf.Msg // Optional alt text of the images, which the host translates in the user's language. nil means the host's default
}

// MessageEntry combines a message file path and content
type MessageEntry struct {
	Path    string // Message file path, which provides language specification
	Content []byte // Message file content
}

// Config describes plugin configuration
// Warning: Unstable API
type Config struct {
	Version       string         // Plugin version, mandatory. Only disclosed to superusers
	Path          string         // Path the plugin's handlers are invoked on
	UIResources   []UIResource   // UI resources to be loaded for the plugin
	UIPlugs       []UIPlug       // UI plugs
	UILogo        *UILogo        // Optional replacement of the host's logo; nil keeps the host's own
	Messages      []MessageEntry // Plugin messages
	XSRFSafePaths []string       // API endpoint path prefixes to exclude from the XSRF (cross-origin) check, relative to plugin API root (may contain leading "/"). Only relevant for endpoints that must accept cross-origin calls with methods other than GET/HEAD/OPTIONS
}

// ComentarioPlugin describes a plugin that handles API and static HTTP calls
// Warning: Unstable API
type ComentarioPlugin interface {
	// ID returns a unique plugin identifier
	ID() string
	// Init initialises the plugin, supplying it with a host reference and an optional secrets config decoder
	Init(host HostApp, secretsDecoder intf.Decoder) error
	// Config should return the plugin's configuration
	Config() Config
	// APIHandler returns a handler that processes API calls relevant to the plugin. Each HTTP request passed to the
	// handler will have a path conforming "<base_path>/api/<plugin_path>[/<subpath>]"
	APIHandler() http.Handler
	// StaticHandler returns a handler that serves static content relevant to the plugin. Each HTTP request passed to
	// the handler will have a path conforming "<base_path>/<plugin_path>[/<subpath>]"
	StaticHandler() http.Handler
	// HandleEvent notifies the plugin of a certain event, which is always passed as a pointer, also providing a
	// transaction, which must be used for all database operations in the context of this event. The transaction is nil
	// for an event fired outside of one (such as TxCommittedEvent), in which case the plugin has to create its own. The
	// plugin may return an error that implements the DisplayableError interface, in which case it'll be displayed to
	// the end user
	HandleEvent(event any, tx intf.Tx) error
}
