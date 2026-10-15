package data

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/go-openapi/strfmt"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/util"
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
type AuditOutcome = intf.AuditOutcome

const (
	AuditOutcomeSuccess = intf.AuditOutcomeSuccess
	AuditOutcomeDenied  = intf.AuditOutcomeDenied
	AuditOutcomeFailed  = intf.AuditOutcomeFailed
)

// AuditActorKind is the kind of the party who performed an audited action
type AuditActorKind = intf.AuditActorKind

const (
	AuditActorUser      = intf.AuditActorUser
	AuditActorSystem    = intf.AuditActorSystem
	AuditActorAnonymous = intf.AuditActorAnonymous
)

// AuditAudience denotes who may read an audit entry
type AuditAudience = intf.AuditAudience

const (
	AuditAudienceSuperuser = intf.AuditAudienceSuperuser
	AuditAudienceDomain    = intf.AuditAudienceDomain
	AuditAudienceSelf      = intf.AuditAudienceSelf
)

// Object types the host knows
const (
	AuditObjectComment = intf.AuditObjectComment
	AuditObjectConfig  = intf.AuditObjectConfig
	AuditObjectDomain  = intf.AuditObjectDomain
	AuditObjectPage    = intf.AuditObjectPage
	AuditObjectUser    = intf.AuditObjectUser
	AuditObjectWebhook = intf.AuditObjectWebhook
)

//----------------------------------------------------------------------------------------------------------------------

// AuditDetails holds the details of an audit entry: message parameters, field changes, and anything else recorded,
// keyed by name. In the database it's stored as a JSON object
type AuditDetails map[string]any

// auditDetailsShrinkLimits are the byte lengths MarshalFit() cuts string values down to, in turn, until the details fit
var auditDetailsShrinkLimits = []int{1024, 128, 16}

// AuditDetailsOf turns the given value, which must serialise into a JSON object (or null), into details, by
// round-tripping it through JSON. Returns nil for a value serialising into null
func AuditDetailsOf(v any) (AuditDetails, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	var d AuditDetails
	if err := json.Unmarshal(b, &d); err != nil {
		return nil, errors.New("not a JSON object")
	}
	return d, nil
}

// Marshal serialises the details into a JSON object, which is "{}" if there are none. Unlike json.Marshal(), it leaves
// HTML characters alone: the details are never rendered as HTML, and escaping them would make each take six bytes
// instead of one
func (d AuditDetails) Marshal() (string, error) {
	if len(d) == 0 {
		return "{}", nil
	}
	b, err := marshalAuditJSON(map[string]any(d))
	return string(b), err
}

// MarshalFit serialises the details like Marshal() does, but if the result is longer than maxLen bytes, cuts down
// string values until it fits, marking the details with "truncated". If that isn't enough, the details are reduced to
// the mark alone
func (d AuditDetails) MarshalFit(maxLen int) (string, error) {
	s, err := d.Marshal()
	if err != nil || len(s) <= maxLen {
		return s, err
	}

	// Parse the details back, which turns any value into plain maps and slices, keeping numbers as they are
	dec := json.NewDecoder(bytes.NewReader([]byte(s)))
	dec.UseNumber()
	var m map[string]any
	if err := dec.Decode(&m); err != nil {
		return "", err
	}

	// Cut the strings ever shorter, until the details fit
	for _, limit := range auditDetailsShrinkLimits {
		sm := util.MapJSONStrings(m, nil, func(s string) string { return util.TruncateStr(s, limit) }).(map[string]any)
		sm["truncated"] = true
		if b, err := marshalAuditJSON(sm); err != nil {
			return "", err
		} else if len(b) <= maxLen {
			return string(b), nil
		}
	}
	b, err := marshalAuditJSON(map[string]any{"truncated": true})
	return string(b), err
}

// marshalAuditJSON serialises the given value into JSON without escaping HTML characters. A NUL character, which
// PostgreSQL's jsonb refuses, is replaced with U+FFFD in every key and string, so that it can't fail the insert
func marshalAuditJSON(v any) ([]byte, error) {
	b, err := util.MarshalJSONUnescaped(v)
	if err != nil || !bytes.Contains(b, []byte(`\u0000`)) {
		return b, err
	}

	// Parse the result back, which turns any value into plain maps and slices, and replace the NULs in it. The check
	// above may also be set off by an escaped backslash followed by "u0000", which this leaves as it is
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.UseNumber()
	var pv any
	if err := dec.Decode(&pv); err != nil {
		return nil, err
	}
	rep := func(s string) string { return strings.ReplaceAll(s, "\x00", "\uFFFD") }
	return util.MarshalJSONUnescaped(util.MapJSONStrings(pv, rep, rep))
}

// AuditChange is a change to a single field, as an audit entry's details record it
type AuditChange struct {
	Key string `json:"key"`           // Name of the field
	Old any    `json:"old,omitempty"` // Value before the change; omitted for a value that mustn't be recorded
	New any    `json:"new,omitempty"` // Value after the change; omitted for a value that mustn't be recorded
}

// AuditChanges collects changes to fields, recording only those whose value actually changed
type AuditChanges []AuditChange

// Add appends a change of the given field, unless its value stays the same. Both values must be of the same comparable
// type, which makes the comparison safe and meaningful at compile time
func (cc AuditChanges) Add[T comparable](key string, oldValue, newValue T) AuditChanges {
	if oldValue == newValue {
		return cc
	}
	return append(cc, AuditChange{Key: key, Old: oldValue, New: newValue})
}

// AddSecret appends a change of the given field without its values, if changed is true
func (cc AuditChanges) AddSecret(key string, changed bool) AuditChanges {
	if !changed {
		return cc
	}
	return append(cc, AuditChange{Key: key})
}

// Details returns the changes as the details of an audit entry, or nil if there are none
func (cc AuditChanges) Details() AuditDetails {
	if len(cc) == 0 {
		return nil
	}
	return AuditDetails{"changes": cc}
}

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
func (e *AuditEntry) ToDTO(message string, details AuditDetails) *models.AuditEntry {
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

// ToPluginEntry converts this entry into an entry of the plugin API
func (e *AuditEntry) ToPluginEntry() *intf.AuditEntry {
	return &intf.AuditEntry{
		ID:          e.ID,
		CreatedTime: e.CreatedTime,
		PluginID:    e.PluginID,
		Action:      e.Action,
		Outcome:     e.Outcome,
		ActorKind:   e.ActorKind,
		ActorUserID: NullUUIDPtr(&e.ActorUserID),
		ActorName:   e.ActorName,
		ObjectType:  e.ObjectType,
		ObjectID:    NullUUIDPtr(&e.ObjectID),
		ObjectName:  e.ObjectName,
		DomainID:    NullUUIDPtr(&e.DomainID),
		Audience:    e.Audience,
		MsgID:       e.MsgID,
		Details:     e.ParsedDetails(),
	}
}

// ParsedDetails returns the entry's details as a map, or nil if there are none, or they can't be parsed. Numbers are
// kept as json.Number, so that a message prints them as recorded rather than as floats ("1e+06")
func (e *AuditEntry) ParsedDetails() AuditDetails {
	var d AuditDetails
	dec := json.NewDecoder(strings.NewReader(e.Details))
	dec.UseNumber()
	if err := dec.Decode(&d); err != nil || len(d) == 0 {
		return nil
	}
	return d
}
