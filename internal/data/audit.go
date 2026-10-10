package data

import (
	"database/sql"
	"encoding/json"
	"time"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/models"
)

const (
	MaxAuditPluginIDLength   = 255   // Maximum length allowed for AuditEntry.PluginID
	MaxAuditActionLength     = 128   // Maximum length allowed for AuditEntry.Action
	MaxAuditNameLength       = 255   // Maximum length allowed for AuditEntry.ActorName and AuditEntry.ObjectName
	MaxAuditObjectTypeLength = 32    // Maximum length allowed for AuditEntry.ObjectType
	MaxAuditMsgIDLength      = 255   // Maximum length allowed for AuditEntry.MsgID
	MaxAuditDetailsLength    = 65536 // Maximum length allowed for AuditEntry.Details
	MaxAuditIPLength         = 39    // Maximum length allowed for AuditEntry.IP
)

// AuditOutcome is the outcome of an audited action
type AuditOutcome string

const (
	AuditOutcomeSuccess AuditOutcome = "success" // The action took place
	AuditOutcomeDenied  AuditOutcome = "denied"  // The action was refused
	AuditOutcomeFailed  AuditOutcome = "failed"  // The action was attempted, but failed
)

// AuditActorKind is the kind of the party who performed an audited action
type AuditActorKind string

const (
	AuditActorUser      AuditActorKind = "user"      // A signed-in user
	AuditActorSystem    AuditActorKind = "system"    // The server itself: a background task, a command-line option
	AuditActorAnonymous AuditActorKind = "anonymous" // An unauthenticated requester, such as someone failing to sign in
)

// AuditAudience denotes who may read an audit entry
type AuditAudience string

const (
	AuditAudienceSuperuser AuditAudience = "superuser" // Superusers only
	AuditAudienceDomain    AuditAudience = "domain"    // Superusers and the owners of the entry's domain
	AuditAudienceSelf      AuditAudience = "self"      // Superusers and the user the entry is about
)

// Object types of the entries recorded by the host
const (
	AuditObjectComment = "comment" // A comment
	AuditObjectConfig  = "config"  // The instance's dynamic configuration
	AuditObjectDomain  = "domain"  // A domain
	AuditObjectUser    = "user"    // A user
	AuditObjectWebhook = "webhook" // A domain webhook
)

//----------------------------------------------------------------------------------------------------------------------

// AuditEntry is a record of the audit log. Its fields are snapshots taken when the entry was recorded: nothing refers
// to another table, so that the entry outlives whatever it names
type AuditEntry struct {
	ID            uuid.UUID      `db:"id"`             // Unique record ID
	CreatedTime   time.Time      `db:"ts_created"`     // When the entry was recorded
	PluginID      string         `db:"plugin_id"`      // ID of the plugin that recorded the entry; empty for the host
	Action        string         `db:"action"`         // Dotted action name, unique within the plugin (or the host)
	Outcome       AuditOutcome   `db:"outcome"`        // Outcome of the action
	ActorKind     AuditActorKind `db:"actor_kind"`     // Kind of the actor
	ActorUserID   uuid.NullUUID  `db:"actor_user_id"`  // ID of the acting user, if it was a user
	ActorName     string         `db:"actor_name"`     // Snapshot of the actor's name and email
	ObjectType    string         `db:"object_type"`    // Type of the object acted on
	ObjectID      uuid.NullUUID  `db:"object_id"`      // ID of the object acted on, if any
	ObjectName    string         `db:"object_name"`    // Snapshot label of the object
	DomainID      uuid.NullUUID  `db:"domain_id"`      // ID of the domain the entry belongs to, if any
	Audience      AuditAudience  `db:"audience"`       // Who may read the entry
	MsgID         string         `db:"msg_id"`         // ID of the message describing the entry
	Details       string         `db:"details"`        // JSON object with message parameters, field changes, etc.
	IP            sql.NullString `db:"ip"`             // Requester IP, if there was a request
	CorrelationID uuid.UUID      `db:"correlation_id"` // ID shared by all entries recorded within one request or task
}

// ToDTO converts this entry into an API model, with the given message, the given details, and the IP and correlation
// ID left out. Telling whether its objects still exist, and what a particular reader may see, is up to the caller
func (e *AuditEntry) ToDTO(message string, details map[string]any) *models.AuditEntry {
	return &models.AuditEntry{
		Action:      e.Action,
		ActorKind:   string(e.ActorKind),
		ActorName:   e.ActorName,
		ActorUserID: NullUUIDStr(&e.ActorUserID),
		CreatedTime: strfmt.DateTime(e.CreatedTime),
		Details:     details,
		DomainID:    NullUUIDStr(&e.DomainID),
		ID:          strfmt.UUID(e.ID.String()),
		Message:     message,
		MsgID:       e.MsgID,
		ObjectID:    NullUUIDStr(&e.ObjectID),
		ObjectName:  e.ObjectName,
		ObjectType:  e.ObjectType,
		Outcome:     models.AuditOutcome(e.Outcome),
		PluginID:    e.PluginID,
	}
}

// ParsedDetails returns the entry's details as a map, or nil if there are none, or they can't be parsed
func (e *AuditEntry) ParsedDetails() map[string]any {
	var m map[string]any
	if err := json.Unmarshal([]byte(e.Details), &m); err != nil || len(m) == 0 {
		return nil
	}
	return m
}
