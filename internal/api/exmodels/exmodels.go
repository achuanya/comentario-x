package exmodels

import (
	"context"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/plugin"
)

// validationStub is a noop Validatable/ContextValidatable implementation, mostly meant for readonly DTOs
type validationStub struct{}

func (s *validationStub) Validate(strfmt.Registry) error                         { return nil }
func (s *validationStub) ContextValidate(context.Context, strfmt.Registry) error { return nil }

//----------------------------------------------------------------------------------------------------------------------

// KeyValueMap represents a typed string-to-string map used
type KeyValueMap map[string]string

// Validate is a part of interfaces.Validatable implementation
func (m KeyValueMap) Validate(strfmt.Registry) error { return nil }

// ContextValidate is a part of interfaces.ContextValidatable implementation
func (m KeyValueMap) ContextValidate(context.Context, strfmt.Registry) error { return nil }

//----------------------------------------------------------------------------------------------------------------------

// StatsDimensionItem is an element name (string) coupled with a count
type StatsDimensionItem struct {
	validationStub
	Count   uint64 `json:"count"   db:"cnt"`
	Element string `json:"element" db:"el"`
}

//----------------------------------------------------------------------------------------------------------------------

type StatsDimensionCounts []StatsDimensionItem

// Validate is a part of interfaces.Validatable implementation
func (s StatsDimensionCounts) Validate(strfmt.Registry) error { return nil }

// ContextValidate is a part of interfaces.ContextValidatable implementation
func (s StatsDimensionCounts) ContextValidate(context.Context, strfmt.Registry) error { return nil }

//----------------------------------------------------------------------------------------------------------------------

// DomainStatsItem contains a domain reference coupled with a count
type DomainStatsItem struct {
	validationStub
	ID    uuid.UUID `json:"id"    db:"id"`   // Unique domain ID
	Host  string    `json:"host"  db:"host"` // Domain host
	Count int64     `json:"count" db:"cnt"`  // Count of related elements in the domain (views/comments)
}

//----------------------------------------------------------------------------------------------------------------------

// PageStatsItem contains a domain page reference coupled with a count
type PageStatsItem struct {
	validationStub
	DomainID   uuid.UUID `json:"domainId"   db:"domain_id"`   // ID of the domain
	DomainHost string    `json:"domainHost" db:"domain_host"` // Host of the domain
	ID         uuid.UUID `json:"id"         db:"id"`          // Unique record ID
	Path       string    `json:"path"       db:"path"`        // Page path
	Title      string    `json:"title"      db:"title"`       // Page title
	Count      int64     `json:"count"      db:"cnt"`         // Count of related elements on the page (views/comments)
}

//----------------------------------------------------------------------------------------------------------------------

// FederatedIdentityProvider contains federated identity provider info
type FederatedIdentityProvider struct {
	validationStub
	ID   string `json:"id"`   // Provider ID
	Name string `json:"name"` // Provider display name
}

//----------------------------------------------------------------------------------------------------------------------

// NotificationSeverity is a severity of a notification, which decides how prominently it's presented
type NotificationSeverity string

const (
	NotificationSeverityInfo    NotificationSeverity = "info"
	NotificationSeverityWarning NotificationSeverity = "warning"
	NotificationSeverityError   NotificationSeverity = "error"
)

// Validate is a part of interfaces.Validatable implementation
func (s NotificationSeverity) Validate(strfmt.Registry) error { return nil }

// ContextValidate is a part of interfaces.ContextValidatable implementation
func (s NotificationSeverity) ContextValidate(context.Context, strfmt.Registry) error {
	return nil
}

//----------------------------------------------------------------------------------------------------------------------

// EmbedNotification is a notification message shown to the visitor in the embedded comment widget
type EmbedNotification struct {
	validationStub
	// ID of the notification message, used to provide a localised text, prefixed by plugin's ID if it originates from
	// one
	ID string `json:"id"`
	// Severity of the notification
	Severity NotificationSeverity `json:"severity"`
	// Notification details, if any
	Details string `json:"details,omitempty"`
}

//----------------------------------------------------------------------------------------------------------------------

// CaptchaInfo describes the CAPTCHA in effect on a domain
type CaptchaInfo struct {
	validationStub
	Provider string   `json:"provider"`          // CAPTCHA provider
	SiteKey  string   `json:"siteKey,omitempty"` // Site key of the provider, if it needs one
	Actions  []string `json:"actions"`           // Actions that require solving a CAPTCHA challenge
}

//----------------------------------------------------------------------------------------------------------------------

// PageInfo contains information about a page displaying comments
type PageInfo struct {
	validationStub
	BaseDocsURL                 string                       `json:"baseDocsUrl"`                 // Base Documentation URL
	TermsOfServiceURL           string                       `json:"termsOfServiceUrl"`           // Terms of Service page URL
	PrivacyPolicyURL            string                       `json:"privacyPolicyUrl"`            // Privacy Policy page URL
	DefaultLangID               string                       `json:"defaultLangId"`               // Default interface language ID
	LiveUpdateEnabled           bool                         `json:"liveUpdateEnabled"`           // Whether the Live update is enabled globally
	DomainID                    uuid.UUID                    `json:"domainId"`                    // Domain ID
	DomainName                  string                       `json:"domainName"`                  // Domain display name
	PageID                      uuid.UUID                    `json:"pageId"`                      // Page ID
	IsDomainReadonly            bool                         `json:"isDomainReadonly"`            // Whether the domain is readonly (no new comments are allowed)
	IsPageReadonly              bool                         `json:"isPageReadonly"`              // Whether the page is readonly (no new comments are allowed)
	AuthAnonymous               bool                         `json:"authAnonymous"`               // Whether commenting by unregistered users is allowed
	AuthUnregisteredRequireName bool                         `json:"authUnregisteredRequireName"` // Whether unregistered commenters are required to specify a name
	AuthLocal                   bool                         `json:"authLocal"`                   // Whether local authentication is allowed
	AuthSso                     bool                         `json:"authSso"`                     // Whether SSO authentication is allowed
	SsoURL                      string                       `json:"ssoUrl"`                      // SSO provider URL
	SsoNonInteractive           bool                         `json:"ssoNonInteractive"`           // Whether to use a non-interactive SSO login
	DefaultSort                 string                       `json:"defaultSort"`                 // Default comment sorting for domain. 1st letter defines the property, 2nd letter the direction
	Idps                        []*FederatedIdentityProvider `json:"idps"`                        // List of enabled federated identity providers
	CommentDeletionAuthor       bool                         `json:"commentDeletionAuthor"`       // Whether comment authors are allowed to delete their comments
	CommentDeletionModerator    bool                         `json:"commentDeletionModerator"`    // Whether domain moderators are allowed to delete comments
	CommentEditingAuthor        bool                         `json:"commentEditingAuthor"`        // Whether comment authors are allowed to edit their comments
	CommentEditingModerator     bool                         `json:"commentEditingModerator"`     // Whether domain moderators are allowed to edit comments
	CommentCustomNameModerator  bool                         `json:"commentCustomNameModerator"`  // Whether domain moderators are allowed to set a custom name
	EnableCommentVoting         bool                         `json:"enableCommentVoting"`         // Whether voting on comments is enabled
	EnableRss                   bool                         `json:"enableRss"`                   // Whether comment RSS feed is enabled
	ShowDeletedComments         bool                         `json:"showDeletedComments"`         // Whether deleted comments should be shown
	MaxCommentLength            int                          `json:"maxCommentLength"`            // Maximum comment text length
	ShowLoginForUnauth          bool                         `json:"showLoginForUnauth"`          // Whether to show login dialog when an unauthenticated user is submitting a comment
	LocalSignupEnabled          bool                         `json:"localSignupEnabled"`          // Whether new users can register locally (with email and password)
	FederatedSignupEnabled      bool                         `json:"federatedSignupEnabled"`      // Whether new users can register via a federated identity provider
	SsoSignupEnabled            bool                         `json:"ssoSignupEnabled"`            // Whether new users can register via SSO
	MarkdownImagesEnabled       bool                         `json:"markdownImagesEnabled"`       // Whether images are enabled in Markdown
	MarkdownLinksEnabled        bool                         `json:"markdownLinksEnabled"`        // Whether links are enabled in Markdown
	MarkdownSpoilersEnabled     bool                         `json:"markdownSpoilersEnabled"`     // Whether spoilers are enabled in Markdown
	MarkdownTablesEnabled       bool                         `json:"markdownTablesEnabled"`       // Whether tables are enabled in Markdown
	NotifyNewComments           bool                         `json:"notifyNewComments"`           // Whether the current user is to be notified about new comments on the page
	Notifications               []*EmbedNotification         `json:"notifications"`               // List of notifications to be displayed above the comments
	Captcha                     *CaptchaInfo                 `json:"captcha,omitempty"`           // CAPTCHA in effect on the domain, nil when no action requires one
}

// AddNotification adds a notification to be displayed above the embedded comment list. The message ID is a bare one for
// a message of Comentario's own, and one namespaced with the plugin ID for a notification contributed by a plugin
func (pi *PageInfo) AddNotification(severity NotificationSeverity, id, details string) {
	pi.Notifications = append(pi.Notifications, &EmbedNotification{Severity: severity, ID: id, Details: details})
}

// AddPluginNotification is like AddNotification, but accepts a plugin.Notification severity and an ID
func (pi *PageInfo) AddPluginNotification(severity plugin.NotificationSeverity, id, details string) {
	pi.AddNotification(NotificationSeverityFromPlugin(severity), id, details)
}

// NotificationSeverityFromPlugin translates a plugin notification severity into its API counterpart, falling back to a
// warning for a value the plugin made up
func NotificationSeverityFromPlugin(s plugin.NotificationSeverity) NotificationSeverity {
	switch s {
	case plugin.NotificationInfo:
		return NotificationSeverityInfo
	case plugin.NotificationError:
		return NotificationSeverityError
	default:
		return NotificationSeverityWarning
	}
}
