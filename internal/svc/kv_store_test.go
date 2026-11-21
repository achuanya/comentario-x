package svc

import (
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/doug-martin/goqu/v9"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/persistence"
)

// TestServiceManager_KVStore_executor checks the store runs its statements in the transaction when there's one, and on
// the database itself otherwise. The latter is the case with SQLite, where WithTx() hands its function a nil
// transaction: passed on as is, that becomes a non-nil DBX holding a nil pointer, and the store's first statement
// panics
func TestServiceManager_KVStore_executor(t *testing.T) {
	db := &persistence.Database{}
	tx := &persistence.DatabaseTx{}
	tests := []struct {
		name string
		tx   *persistence.DatabaseTx
		want persistence.DBX
	}{
		{"in a transaction", tx, tx},
		{"no transaction  ", nil, db},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m := &serviceManager{db: db}
			s, ok := m.KVStore(tt.tx, "acme", "events", 0).(*kvStore)
			if !ok {
				t.Fatalf("KVStore() returned %T, want *kvStore", s)
			}
			if got := s.dbx(); got != tt.want {
				t.Errorf("KVStore().dbx() = %#v, want %#v", got, tt.want)
			}
		})
	}
}

func Test_newKVStore_nameValidation(t *testing.T) {
	tests := []struct {
		name    string
		store   string
		wantErr bool
	}{
		{"simple            ", "events", false},
		{"digits            ", "42", false},
		{"underscore        ", "order_events", false},
		{"dot               ", "order.events", false},
		{"dash              ", "order-events", false},
		{"mixed case        ", "OrderEvents_v2.1-beta", false},
		{"maximum length    ", strings.Repeat("a", MaxKVStoreNameLength), false},
		{"empty             ", "", true},
		{"too long          ", strings.Repeat("a", MaxKVStoreNameLength+1), true},
		{"leading underscore", "_events", true},
		{"leading dot       ", ".events", true},
		{"leading dash      ", "-events", true},
		{"space             ", "order events", true},
		{"slash             ", "order/events", true},
		{"path traversal    ", "../other", true},
		{"SQL wildcard      ", "order%", true},
		{"quote             ", "order'events", true},
		{"non-ASCII         ", "ereignisse-für-bestellungen", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := newKVStore(nil, nil, "acme", tt.store, 0).err
			if gotErr := err != nil; gotErr != tt.wantErr {
				t.Errorf("newKVStore(%q).err = %v, want error = %v", tt.store, err, tt.wantErr)
			} else if gotErr && !errors.Is(err, ErrInvalidKVStoreName) {
				t.Errorf("newKVStore(%q).err = %v, want it to wrap ErrInvalidKVStoreName", tt.store, err)
			}
		})
	}
}

func TestKVStore_invalidNameIsReportedByEveryMethod(t *testing.T) {
	// A bad name is only rejected when the store is used, so every entry point has to surface it rather than reach for
	// the database with a store that was never resolved
	s := newKVStore(nil, nil, "acme", "no good", time.Hour)
	ops := map[string]func() error{
		"Add":    func() error { _, err := s.Add("k", "v"); return err },
		"AddTTL": func() error { _, err := s.AddTTL("k", "v", time.Minute); return err },
		"Clear":  s.Clear,
		"Delete": func() error { return s.Delete("k") },
		"Drop":   s.Drop,
		"Get":    func() error { _, _, err := s.Get("k"); return err },
		"GetAll": func() error { _, err := s.GetAll(""); return err },
		"Set":    func() error { return s.Set("k", "v") },
		"SetTTL": func() error { return s.SetTTL("k", "v", time.Minute) },
	}
	for name, op := range ops {
		t.Run(name, func(t *testing.T) {
			if err := op(); !errors.Is(err, ErrInvalidKVStoreName) {
				t.Errorf("%s() error = %v, want it to wrap ErrInvalidKVStoreName", name, err)
			}
		})
	}
}

func Test_kvExpiryOf(t *testing.T) {
	tests := []struct {
		name string
		ttl  time.Duration
		want time.Duration // Expected distance from now; 0 means the entry must not expire at all
	}{
		{"a minute          ", time.Minute, time.Minute},
		{"three days        ", 72 * time.Hour, 72 * time.Hour},
		{"zero is permanent ", 0, 0},
		{"a negative one too", -time.Hour, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			before := time.Now().UTC()
			got := kvExpiryOf(tt.ttl)
			after := time.Now().UTC()

			if tt.want == 0 {
				if got.Valid {
					t.Errorf("kvExpiryOf() = %v, want no expiry", got.Time)
				}
			} else if !got.Valid {
				t.Errorf("kvExpiryOf() = no expiry, want %v from now", tt.want)
			} else if got.Time.Before(before.Add(tt.want)) || got.Time.After(after.Add(tt.want)) {
				t.Errorf("kvExpiryOf() = %v, want %v from now", got.Time, tt.want)
			}
		})
	}
}

func TestKVStore_defaultTTLSeconds(t *testing.T) {
	tests := []struct {
		ttl  time.Duration
		want int
	}{
		{72 * time.Hour, 259200},
		{time.Second, 1},
		{1500 * time.Millisecond, 1},
		{500 * time.Millisecond, 0},
		{0, 0},
		{-time.Hour, 0},
	}
	for _, tt := range tests {
		t.Run(tt.ttl.String(), func(t *testing.T) {
			if got := (&kvStore{ttl: tt.ttl}).defaultTTLSeconds(); got != tt.want {
				t.Errorf("defaultTTLSeconds() = %d, want %d", got, tt.want)
			}
		})
	}
}

// TestKVStore_sql renders every statement the store issues against both dialects Comentario supports. goqu's sqlite3
// dialect is the reason Add() takes two statements instead of one conditional upsert, so the shape of these is worth
// pinning down: a dialect that silently drops a clause here would produce a store that deduplicates nothing
func TestKVStore_sql(t *testing.T) {
	storeID := uuid.MustParse("11111111-2222-3333-4444-555555555555")
	now := time.Date(2026, 9, 18, 10, 0, 0, 0, time.UTC)
	expires := sql.NullTime{Time: now.Add(time.Hour), Valid: true}

	tests := []struct {
		name string
		sql  func(s *kvStore, x persistence.DBX) (string, []any, error)
		want map[string][]string // Fragments the rendered statement must contain, per dialect
	}{
		{
			"selectStore",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtSelectStore(x).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`FROM "cm_plugin_stores"`, `"plugin_id" = $`, `"name" = $`},
				"sqlite3ex": {"FROM `cm_plugin_stores`", "`plugin_id` = ?", "`name` = ?"},
			},
		},
		{
			"insertStore",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtInsertStore(x).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`INSERT INTO "cm_plugin_stores"`, "ON CONFLICT", "DO NOTHING"},
				"sqlite3ex": {"INSERT OR IGNORE INTO", "`cm_plugin_stores`", "DO NOTHING"},
			},
		},
		{
			"updateStoreTTL",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtUpdateStoreTTL(x, &storeID, 42).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`UPDATE "cm_plugin_stores"`, `"default_ttl"=$`, `"id" = $`},
				"sqlite3ex": {"UPDATE `cm_plugin_stores`", "`default_ttl`=?", "`id` = ?"},
			},
		},
		{
			"insertEntry",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtInsertEntry(x, &storeID, "k", "v", now, expires, false).Prepared(true).ToSQL()
			},
			map[string][]string{
				// Nothing is overwritten, which is what makes the insert a deduplication primitive
				"postgres":  {`INSERT INTO "cm_plugin_store_data"`, "ON CONFLICT", "DO NOTHING"},
				"sqlite3ex": {"INSERT OR IGNORE INTO", "`cm_plugin_store_data`", "DO NOTHING"},
			},
		},
		{
			"upsertEntry",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtInsertEntry(x, &storeID, "k", "v", now, expires, true).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`INSERT INTO "cm_plugin_store_data"`, "ON CONFLICT (store_id,key) DO UPDATE SET", `"value"=$`},
				"sqlite3ex": {"INSERT INTO `cm_plugin_store_data`", "(store_id,key) DO UPDATE SET", "`value`=?"},
			},
		},
		{
			"takeOverEntry",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtTakeOverEntry(x, &storeID, "k", "v", now, expires).Prepared(true).ToSQL()
			},
			map[string][]string{
				// The expiry condition is the whole point: a live entry must be left alone
				"postgres": {`UPDATE "cm_plugin_store_data"`, `"ts_expires" IS NOT NULL`, `"ts_expires" <= $`},
				// goqu's sqlite3 dialect binds the NULL rather than inlining it; SQLite's IS is null-safe, so it
				// means the same thing
				"sqlite3ex": {"UPDATE `cm_plugin_store_data`", "`ts_expires` IS NOT ?", "`ts_expires` <= ?"},
			},
		},
		{
			"selectEntry",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtSelectEntry(x, &storeID, "k").Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`SELECT "value"`, `"ts_expires" IS NULL`, `"ts_expires" > $`},
				"sqlite3ex": {"SELECT `value`", "`ts_expires` IS ?", "`ts_expires` > ?"},
			},
		},
		{
			"selectEntries, no prefix",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtSelectEntries(x, &storeID, "").Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`SELECT "key", "value"`, `"store_id" = $`},
				"sqlite3ex": {"SELECT `key`, `value`", "`store_id` = ?"},
			},
		},
		{
			"selectEntries, prefix",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtSelectEntries(x, &storeID, "a_b%c").Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`"key" like $3 escape '\'`},
				"sqlite3ex": {"`key` like ? escape '\\'"},
			},
		},
		{
			"deleteStore",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtDeleteStore(x, &storeID).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`DELETE FROM "cm_plugin_stores"`, `"id" = $`},
				"sqlite3ex": {"DELETE FROM `cm_plugin_stores`", "`id` = ?"},
			},
		},
		{
			"deleteEntry",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtDeleteEntry(x, &storeID, "k").Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`DELETE FROM "cm_plugin_store_data"`, `"key" = $`},
				"sqlite3ex": {"DELETE FROM `cm_plugin_store_data`", "`key` = ?"},
			},
		},
		{
			"deleteEntries",
			func(s *kvStore, x persistence.DBX) (string, []any, error) {
				return s.stmtDeleteEntries(x, &storeID).Prepared(true).ToSQL()
			},
			map[string][]string{
				"postgres":  {`DELETE FROM "cm_plugin_store_data"`, `"store_id" = $`},
				"sqlite3ex": {"DELETE FROM `cm_plugin_store_data`", "`store_id` = ?"},
			},
		},
	}
	for _, tt := range tests {
		for _, dialect := range []string{"postgres", "sqlite3ex"} {
			t.Run(tt.name+"/"+dialect, func(t *testing.T) {
				got, _, err := tt.sql(newKVStore(nil, nil, "acme", "order_events", 72*time.Hour), goqu.Dialect(dialect))
				if err != nil {
					t.Fatalf("ToSQL() failed: %v", err)
				}
				for _, w := range tt.want[dialect] {
					if !strings.Contains(got, w) {
						t.Errorf("rendered SQL doesn't contain %q:\n%s", w, got)
					}
				}
			})
		}
	}
}

// TestKVStore_sqlEscapesLikePattern verifies the prefix reaches the database escaped, so that a '%' or a '_' in it is
// matched literally instead of acting as a wildcard
func TestKVStore_sqlEscapesLikePattern(t *testing.T) {
	storeID := uuid.New()
	tests := []struct {
		prefix string
		want   string
	}{
		{"plain", `plain%`},
		{"a%b", `a\%b%`},
		{"a_b", `a\_b%`},
		{`a\b`, `a\\b%`},
		{`%`, `\%%`},
	}
	for _, tt := range tests {
		t.Run(tt.prefix, func(t *testing.T) {
			s := newKVStore(nil, nil, "acme", "events", 0)
			_, args, err := s.stmtSelectEntries(goqu.Dialect("postgres"), &storeID, tt.prefix).Prepared(true).ToSQL()
			if err != nil {
				t.Fatalf("ToSQL() failed: %v", err)
			}
			if len(args) == 0 || args[len(args)-1] != tt.want {
				t.Errorf("LIKE pattern = %v, want %q", args[len(args)-1:], tt.want)
			}
		})
	}
}

func TestKVStore_validateEntry(t *testing.T) {
	s := newKVStore(nil, nil, "acme", "events", 0)
	tests := []struct {
		name    string
		key     string
		value   string
		wantErr bool
	}{
		{"ordinary            ", "k", "v", false},
		{"empty value         ", "k", "", false},
		{"maximum-length key  ", strings.Repeat("k", MaxKVKeyLength), "v", false},
		{"maximum-length value", "k", strings.Repeat("v", MaxKVValueLength), false},
		{"empty key           ", "", "v", true},
		{"over-long key       ", strings.Repeat("k", MaxKVKeyLength+1), "v", true},
		{"over-long value     ", "k", strings.Repeat("v", MaxKVValueLength+1), true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := s.validateEntry(tt.key, tt.value); (err != nil) != tt.wantErr {
				t.Errorf("validateEntry() error = %v, want error = %v", err, tt.wantErr)
			}
		})
	}
}
