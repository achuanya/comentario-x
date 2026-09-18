package data

import (
	"database/sql"
	"time"

	"github.com/google/uuid"
)

// PluginStore represents a named key-value store belonging to a plugin
type PluginStore struct {
	ID          uuid.UUID `db:"id"          goqu:"skipupdate"` // Unique record ID
	PluginID    string    `db:"plugin_id"   goqu:"skipupdate"` // ID of the plugin owning the store
	Name        string    `db:"name"        goqu:"skipupdate"` // Store name, unique within the plugin
	DefaultTTL  int       `db:"default_ttl"`                   // Lifetime applied to entries stored without one, in seconds; 0 means they never expire
	CreatedTime time.Time `db:"ts_created"  goqu:"skipupdate"` // When the record was created
}

//----------------------------------------------------------------------------------------------------------------------

// PluginStoreEntry represents a single key-value pair in a PluginStore
type PluginStoreEntry struct {
	StoreID     uuid.UUID    `db:"store_id"   goqu:"skipupdate"` // Reference to the store the entry belongs to
	Key         string       `db:"key"        goqu:"skipupdate"` // Entry key, unique within the store
	Value       string       `db:"value"`                        // Entry value
	UpdatedTime time.Time    `db:"ts_updated"`                   // When the record was last updated
	ExpiresTime sql.NullTime `db:"ts_expires"`                   // When the entry expires; null means it never does
}
