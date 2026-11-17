package svc

import (
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/doug-martin/goqu/v9/exp"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
)

const (
	MaxKVStoreNameLength = 255   // Maximum length allowed for a key-value store name
	MaxKVKeyLength       = 255   // Maximum length allowed for a key-value store entry key
	MaxKVValueLength     = 65536 // Maximum length allowed for a key-value store entry value
)

// ErrInvalidKVStoreName is returned by every method of a store whose name failed to validate
var ErrInvalidKVStoreName = errors.New("invalid key-value store name")

// kvStoreNameRegex matches the store names considered valid: an alphanumeric, optionally followed by alphanumerics,
// underscores, dots and dashes. Deliberately narrow, since the name is the only thing telling one store of a plugin
// from another
var kvStoreNameRegex = regexp.MustCompile(`^[0-9A-Za-z][0-9A-Za-z_.-]*$`)

// kvLikeEscaper escapes the characters LIKE would otherwise read as wildcards, using a backslash
var kvLikeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

//----------------------------------------------------------------------------------------------------------------------

// newKVStore returns a new kvStore running its statements in the given transaction, if any, otherwise on the database,
// owned by the plugin with the given ID. Neither the store record nor its entries are touched until the first operation
// that needs them
func newKVStore(tx *persistence.DatabaseTx, db *persistence.Database, pluginID, name string, defaultTTL time.Duration) *kvStore {
	s := &kvStore{tx: tx, db: db, pluginID: pluginID, name: name, ttl: defaultTTL}

	// Validate the name once, up front: the error that produces is what every method of this store returns from here on
	if l := len(name); l == 0 || l > MaxKVStoreNameLength || !kvStoreNameRegex.MatchString(name) {
		s.err = fmt.Errorf("%w: %q", ErrInvalidKVStoreName, name)
	}
	return s
}

// kvStore is an intf.KVStore implementation storing its entries in the database, scoped to a single plugin and store
// name
type kvStore struct {
	dbTxAware
	pluginID string        // ID of the plugin owning the store
	name     string        // Store name, unique within the plugin
	ttl      time.Duration // Lifetime Add() and Set() store entries with; zero or less means they never expire
	id       *uuid.UUID    // ID of the store record, resolved on first use
	err      error         // Error rendering this store unusable, if any
}

// String returns a string representation of this instance
func (s *kvStore) String() string {
	if s == nil {
		return "*kvStore[nil]"
	}
	return fmt.Sprintf("*kvStore[plugin=%q, name=%q]", s.pluginID, s.name)
}

func (s *kvStore) Add(key, value string) (bool, error) {
	return s.AddTTL(key, value, s.ttl)
}

func (s *kvStore) AddTTL(key, value string, ttl time.Duration) (bool, error) {
	logger.Debugf("kvStore.AddTTL(%q, ..., %v) [%s]", key, ttl, s)

	// Validate the entry and resolve the store, creating one if there's none yet
	storeID, err := s.validateAndResolve(key, value)
	if err != nil {
		return false, err
	}

	// Try to insert a new entry. This is the atomic half of the operation and the deduplication primitive itself: of
	// any number of concurrent callers, exactly one inserts the row and every other one finds it already there
	now := time.Now().UTC()
	expires := kvExpiryOf(ttl)
	if cnt, err := s.exec("kvStore.AddTTL/Insert", s.stmtInsertEntry(s.dbx(), storeID, key, value, now, expires, false)); err != nil {
		return false, err
	} else if cnt > 0 {
		return true, nil
	}

	// An entry with this key is already there, but it may have expired, in which case this call takes it over. That
	// can't be folded into the statement above: goqu's sqlite3 dialect doesn't support a WHERE clause on a conflict
	// update, so the condition has to live in a statement of its own
	cnt, err := s.exec("kvStore.AddTTL/Update", s.stmtTakeOverEntry(s.dbx(), storeID, key, value, now, expires))
	return cnt > 0, err
}

func (s *kvStore) Clear() error {
	logger.Debugf("kvStore.Clear() [%s]", s)

	// Resolve the store. One that doesn't exist holds no entries, so there's nothing to clear
	storeID, err := s.storeID(false)
	if err != nil || storeID == nil {
		return err
	}

	_, err = s.exec("kvStore.Clear/Delete", s.stmtDeleteEntries(s.dbx(), storeID))
	return err
}

func (s *kvStore) Delete(key string) error {
	logger.Debugf("kvStore.Delete(%q) [%s]", key, s)

	// Resolve the store. One that doesn't exist holds no entries, so there's nothing to remove
	storeID, err := s.storeID(false)
	if err != nil || storeID == nil {
		return err
	}

	_, err = s.exec("kvStore.Delete/Delete", s.stmtDeleteEntry(s.dbx(), storeID, key))
	return err
}

func (s *kvStore) Drop() error {
	logger.Debugf("kvStore.Drop() [%s]", s)

	// Resolve the store. One that doesn't exist needs no dropping
	storeID, err := s.storeID(false)
	if err != nil || storeID == nil {
		return err
	}

	// Remove the store's own record. Its entries go with it, through the cascade on their foreign key
	if _, err := s.exec("kvStore.Drop/Delete", s.stmtDeleteStore(s.dbx(), storeID)); err != nil {
		return err
	}

	// Forget the resolved ID: the record it points at is gone, so a subsequent write has to create a new one instead
	// of hanging entries off a row that no longer exists
	s.id = nil
	return nil
}

func (s *kvStore) Get(key string) (string, bool, error) {
	logger.Debugf("kvStore.Get(%q) [%s]", key, s)

	// Resolve the store. One that doesn't exist holds no entries
	storeID, err := s.storeID(false)
	if err != nil || storeID == nil {
		return "", false, err
	}

	// Query the entry, disregarding an expired one whether or not it's been purged yet
	var value string
	found, err := s.stmtSelectEntry(s.dbx(), storeID, key).ScanVal(&value)
	if err != nil {
		return "", false, translateDBErrors("kvStore.Get/ScanVal", err)
	}
	return value, found, nil
}

func (s *kvStore) GetAll(prefix string) (intf.AttrValues, error) {
	logger.Debugf("kvStore.GetAll(%q) [%s]", prefix, s)

	// Resolve the store. One that doesn't exist holds no entries
	storeID, err := s.storeID(false)
	if err != nil || storeID == nil {
		return intf.AttrValues{}, err
	}

	// Query the live entries
	var entries []data.PluginStoreEntry
	if err := s.stmtSelectEntries(s.dbx(), storeID, prefix).ScanStructs(&entries); err != nil {
		return nil, translateDBErrors("kvStore.GetAll/ScanStructs", err)
	}

	// Convert the slice into a map
	m := intf.AttrValues{}
	for _, e := range entries {
		m[e.Key] = e.Value
	}
	return m, nil
}

func (s *kvStore) Set(key, value string) error {
	return s.SetTTL(key, value, s.ttl)
}

func (s *kvStore) SetTTL(key, value string, ttl time.Duration) error {
	logger.Debugf("kvStore.SetTTL(%q, ..., %v) [%s]", key, ttl, s)

	// Validate the entry and resolve the store, creating one if there's none yet
	storeID, err := s.validateAndResolve(key, value)
	if err != nil {
		return err
	}

	// Insert the entry, overwriting any existing one. Unlike the conflict update in AddTTL() this one is
	// unconditional, so it's expressible in a single statement on both dialects
	now := time.Now().UTC()
	_, err = s.exec("kvStore.SetTTL/Insert", s.stmtInsertEntry(s.dbx(), storeID, key, value, now, kvExpiryOf(ttl), true))
	return err
}

// exec runs the given statement and returns the number of rows it affected
func (s *kvStore) exec(op string, x persistence.Executable) (int64, error) {
	res, err := x.Executor().Exec()
	if err != nil {
		return 0, translateDBErrors(op, err)
	}
	cnt, err := res.RowsAffected()
	if err != nil {
		return 0, translateDBErrors(op+"/RowsAffected", err)
	}
	return cnt, nil
}

// find returns the store's record, or nil if the plugin has no store by that name
func (s *kvStore) find() (*data.PluginStore, error) {
	var ps data.PluginStore
	found, err := s.stmtSelectStore(s.dbx()).ScanStruct(&ps)
	if err != nil {
		return nil, translateDBErrors("kvStore.find/ScanStruct", err)
	} else if !found {
		return nil, nil
	}
	return &ps, nil
}

// storeID resolves and returns the ID of the store record. createIfMissing tells whether a missing record is to be
// brought into existence, which is what storing an entry asks for, and it also gates refreshing an outdated default
// TTL; with createIfMissing false a missing record instead yields a nil ID and no error, and nothing is written at all
func (s *kvStore) storeID(createIfMissing bool) (*uuid.UUID, error) {
	// A store whose name didn't validate is unusable
	if s.err != nil {
		return nil, s.err
	}

	// Return the ID resolved earlier, if any. It's only ever memoised for the lifetime of this instance, which doesn't
	// outlive the transaction it was created for: a store record inserted in a transaction that then gets rolled back
	// must not leave behind an ID pointing at a row that no longer exists
	if s.id != nil {
		return s.id, nil
	}

	// Query the existing record
	ps, err := s.find()
	if err != nil {
		return nil, err
	}

	// The store exists
	if ps != nil {
		// Bring the recorded default TTL in line with the one this instance was created with, so the column keeps
		// describing the store the way its owner currently sees it. Only ever when storing an entry: a read has no
		// business changing anything, and nothing reads the column back
		if ttl := s.defaultTTLSeconds(); createIfMissing && ttl != ps.DefaultTTL {
			if _, err := s.exec("kvStore.storeID/Update", s.stmtUpdateStoreTTL(s.dbx(), &ps.ID, ttl)); err != nil {
				return nil, err
			}
		}
		s.id = &ps.ID
		return s.id, nil
	}

	// There's no such store and the caller doesn't want one created
	if !createIfMissing {
		return nil, nil
	}

	// Insert a new store record, tolerating a concurrent insertion of the same one
	if _, err := s.exec("kvStore.storeID/Insert", s.stmtInsertStore(s.dbx())); err != nil {
		return nil, err
	}

	// Re-read the record rather than trusting the ID just generated: the insertion above is a no-op if another
	// transaction got there first, in which case it's that transaction's ID the entries have to point at
	if ps, err := s.find(); err != nil {
		return nil, err
	} else if ps == nil {
		return nil, fmt.Errorf("key-value store %s vanished right after it was created", s)
	} else {
		s.id = &ps.ID
		return s.id, nil
	}
}

// defaultTTLSeconds returns the store's default entry lifetime the way it's recorded, in whole seconds
func (s *kvStore) defaultTTLSeconds() int {
	if s.ttl <= 0 {
		return 0
	}
	return int(s.ttl.Seconds())
}

// validateAndResolve validates the given entry key and value, then resolves the store, creating one if there's none yet
func (s *kvStore) validateAndResolve(key, value string) (*uuid.UUID, error) {
	if err := s.validateEntry(key, value); err != nil {
		return nil, err
	}
	return s.storeID(true)
}

// validateEntry checks the given entry key and value against the limits the columns holding them impose
func (s *kvStore) validateEntry(key, value string) error {
	if l := len(key); l == 0 {
		return fmt.Errorf("cannot store a value in %s: the key is empty", s)
	} else if l > MaxKVKeyLength {
		return fmt.Errorf("cannot store a value in %s (key=%q): key is too long: %d bytes, %d allowed", s, key, l, MaxKVKeyLength)
	}
	if l := len(value); l > MaxKVValueLength {
		return fmt.Errorf("cannot store a value in %s (key=%q): value is too long: %d bytes, %d allowed", s, key, l, MaxKVValueLength)
	}
	return nil
}

// stmtSelectStore returns the query fetching the store's own record
func (s *kvStore) stmtSelectStore(x persistence.DBX) *goqu.SelectDataset {
	return x.From("cm_plugin_stores").Where(goqu.Ex{"plugin_id": s.pluginID, "name": s.name})
}

// stmtInsertStore returns the statement creating the store's record, doing nothing if it's already there
func (s *kvStore) stmtInsertStore(x persistence.DBX) *goqu.InsertDataset {
	return x.Insert("cm_plugin_stores").
		Rows(&data.PluginStore{
			ID:          uuid.New(),
			PluginID:    s.pluginID,
			Name:        s.name,
			DefaultTTL:  s.defaultTTLSeconds(),
			CreatedTime: time.Now().UTC(),
		}).
		OnConflict(goqu.DoNothing())
}

// stmtUpdateStoreTTL returns the statement recording a new default entry lifetime for the store
func (s *kvStore) stmtUpdateStoreTTL(x persistence.DBX, storeID *uuid.UUID, ttl int) *goqu.UpdateDataset {
	return x.Update("cm_plugin_stores").Set(goqu.Record{"default_ttl": ttl}).Where(goqu.Ex{"id": storeID})
}

// stmtDeleteStore returns the statement removing the store's own record, and with it, by cascade, all of its entries
func (s *kvStore) stmtDeleteStore(x persistence.DBX, storeID *uuid.UUID) *goqu.DeleteDataset {
	return x.Delete("cm_plugin_stores").Where(goqu.Ex{"id": storeID})
}

// stmtInsertEntry returns the statement storing an entry. If overwrite is true, an existing entry with the same key is
// replaced, otherwise it's left untouched and the statement affects no rows
func (s *kvStore) stmtInsertEntry(x persistence.DBX, storeID *uuid.UUID, key, value string, now time.Time, expires sql.NullTime, overwrite bool) *goqu.InsertDataset {
	var conflict exp.ConflictExpression = goqu.DoNothing()
	if overwrite {
		conflict = goqu.DoUpdate("store_id,key", goqu.Record{"value": value, "ts_updated": now, "ts_expires": expires})
	}
	return x.Insert("cm_plugin_store_data").
		Rows(&data.PluginStoreEntry{StoreID: *storeID, Key: key, Value: value, UpdatedTime: now, ExpiresTime: expires}).
		OnConflict(conflict)
}

// stmtTakeOverEntry returns the statement overwriting an entry that has expired, and only such an entry
func (s *kvStore) stmtTakeOverEntry(x persistence.DBX, storeID *uuid.UUID, key, value string, now time.Time, expires sql.NullTime) *goqu.UpdateDataset {
	return x.Update("cm_plugin_store_data").
		Set(goqu.Record{"value": value, "ts_updated": now, "ts_expires": expires}).
		Where(
			goqu.Ex{"store_id": storeID, "key": key},
			goqu.C("ts_expires").IsNotNull(),
			goqu.C("ts_expires").Lte(now))
}

// stmtSelectEntry returns the query fetching the value of a single live entry
func (s *kvStore) stmtSelectEntry(x persistence.DBX, storeID *uuid.UUID, key string) *goqu.SelectDataset {
	return x.From("cm_plugin_store_data").
		Select("value").
		Where(goqu.Ex{"store_id": storeID, "key": key}, kvLiveEntryExpr())
}

// stmtSelectEntries returns the query fetching the live entries whose key starts with the given prefix; an empty
// prefix matches every entry of the store
func (s *kvStore) stmtSelectEntries(x persistence.DBX, storeID *uuid.UUID, prefix string) *goqu.SelectDataset {
	q := x.From("cm_plugin_store_data").
		Select("key", "value").
		Where(goqu.Ex{"store_id": storeID}, kvLiveEntryExpr())
	if prefix != "" {
		q = q.Where(kvKeyPrefixExpr(prefix))
	}
	return q
}

// stmtDeleteEntry returns the statement removing a single entry, expired or not
func (s *kvStore) stmtDeleteEntry(x persistence.DBX, storeID *uuid.UUID, key string) *goqu.DeleteDataset {
	return x.Delete("cm_plugin_store_data").Where(goqu.Ex{"store_id": storeID, "key": key})
}

// stmtDeleteEntries returns the statement removing every entry of the store
func (s *kvStore) stmtDeleteEntries(x persistence.DBX, storeID *uuid.UUID) *goqu.DeleteDataset {
	return x.Delete("cm_plugin_store_data").Where(goqu.Ex{"store_id": storeID})
}

//----------------------------------------------------------------------------------------------------------------------

// kvExpiryOf returns the point in time an entry stored now with the given TTL expires at. A ttl of zero or less means
// the entry never expires, which is also what a store whose default lifetime is zero hands down through Add()/Set()
func kvExpiryOf(ttl time.Duration) sql.NullTime {
	if ttl <= 0 {
		return sql.NullTime{}
	}
	return sql.NullTime{Time: time.Now().UTC().Add(ttl), Valid: true}
}

// kvLiveEntryExpr returns an expression matching the store entries that haven't expired
func kvLiveEntryExpr() goqu.Expression {
	return goqu.Or(goqu.C("ts_expires").IsNull(), goqu.C("ts_expires").Gt(time.Now().UTC()))
}

// kvKeyPrefixExpr returns an expression matching the store entries whose key starts with the given prefix. The prefix
// is escaped first, because LIKE would otherwise read a '%' or a '_' in it as a wildcard
func kvKeyPrefixExpr(prefix string) goqu.Expression {
	return goqu.L("? like ? escape '\\'", goqu.C("key"), kvLikeEscaper.Replace(prefix)+"%")
}
