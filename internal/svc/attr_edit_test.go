package svc

import (
	"errors"
	"maps"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/data"
)

// memAttrStore is an in-memory intf.AttrStore holding the attributes of a single owner
type memAttrStore struct {
	vals intf.AttrValues
	sets int // Number of Set() calls made
}

func (s *memAttrStore) FindByAttrValue(string, string) ([]uuid.UUID, error) {
	panic("not implemented")
}

func (s *memAttrStore) GetAll(*uuid.UUID) (intf.AttrValues, error) {
	return maps.Clone(s.vals), nil
}

func (s *memAttrStore) Set(_ *uuid.UUID, attrs intf.AttrValues) error {
	s.sets++
	for k, v := range attrs {
		if v == "" {
			delete(s.vals, k)
		} else {
			s.vals[k] = v
		}
	}
	return nil
}

func (s *memAttrStore) SetAll(*uuid.UUID, intf.AttrValues) error {
	panic("not implemented")
}

// ch is a shorthand for creating an AttrChange
func ch(key, oldValue, newValue string) plugin.AttrChange {
	return plugin.AttrChange{Key: key, OldValue: oldValue, NewValue: newValue}
}

func Test_attrEdit_apply(t *testing.T) {
	objection := []plugin.Notification{{Severity: plugin.NotificationWarning, ID: "p.oops"}}
	ouch := errors.New("ouch")
	tests := []struct {
		name       string
		changes    []plugin.AttrChange
		force      bool
		objections []plugin.Notification
		beforeErr  error
		wantErrID  string // ID of the displayable error expected
		wantErr    error  // Other error expected
		wantObj    bool   // Whether an objection is expected
		wantFired  []plugin.AttrChange
		wantVals   intf.AttrValues
	}{
		{
			name:      "add, change and remove",
			changes:   []plugin.AttrChange{ch("c", "", "3"), ch("a", "1", "11"), ch("b", "2", "")},
			wantFired: []plugin.AttrChange{ch("c", "", "3"), ch("a", "1", "11"), ch("b", "2", "")},
			wantVals:  intf.AttrValues{"a": "11", "c": "3"},
		},
		{
			name:      "no-op changes dropped",
			changes:   []plugin.AttrChange{ch("a", "1", "1"), ch("b", "2", "22")},
			wantFired: []plugin.AttrChange{ch("b", "2", "22")},
			wantVals:  intf.AttrValues{"a": "1", "b": "22"},
		},
		{
			name:     "nothing changes",
			changes:  []plugin.AttrChange{ch("a", "1", "1"), ch("x", "", "")},
			wantVals: intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "stale old value",
			changes:   []plugin.AttrChange{ch("b", "2", "22"), ch("a", "0", "11")},
			wantErrID: "attrs-changed",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "key that has appeared meanwhile",
			changes:   []plugin.AttrChange{ch("b", "", "22")},
			wantErrID: "attrs-changed",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "empty key",
			changes:   []plugin.AttrChange{ch("", "", "x")},
			wantErrID: "invalid-input-data",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "key with surrounding space",
			changes:   []plugin.AttrChange{ch(" c", "", "x")},
			wantErrID: "invalid-input-data",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "duplicate key",
			changes:   []plugin.AttrChange{ch("c", "", "x"), ch("c", "", "y")},
			wantErrID: "invalid-input-data",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "key too long",
			changes:   []plugin.AttrChange{ch(strings.Repeat("k", MaxAttrKeyLength+1), "", "x")},
			wantErrID: "invalid-input-data",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:      "value too long",
			changes:   []plugin.AttrChange{ch("c", "", strings.Repeat("v", MaxAttrValueLength+1))},
			wantErrID: "invalid-input-data",
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:       "objection",
			changes:    []plugin.AttrChange{ch("a", "1", "11")},
			objections: objection,
			wantObj:    true,
			wantVals:   intf.AttrValues{"a": "1", "b": "2"},
		},
		{
			name:       "objection overridden",
			changes:    []plugin.AttrChange{ch("a", "1", "11")},
			force:      true,
			objections: objection,
			wantFired:  []plugin.AttrChange{ch("a", "1", "11")},
			wantVals:   intf.AttrValues{"a": "11", "b": "2"},
		},
		{
			name:      "refusal can't be overridden",
			changes:   []plugin.AttrChange{ch("a", "1", "11")},
			force:     true,
			beforeErr: ouch,
			wantErr:   ouch,
			wantVals:  intf.AttrValues{"a": "1", "b": "2"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			store := &memAttrStore{vals: intf.AttrValues{"a": "1", "b": "2"}}
			var fired []plugin.AttrChange
			ae := &attrEdit{
				store:     store,
				ownerID:   &uuid.UUID{},
				ownerDesc: "test owner",
				actor:     &data.User{Email: "root@example.com"},
				before: func(cc []plugin.AttrChange) ([]plugin.Notification, error) {
					return tt.objections, tt.beforeErr
				},
				after: func(cc []plugin.AttrChange) error {
					fired = cc
					return nil
				},
			}
			err := ae.apply(tt.changes, tt.force)

			// Check the error
			obj, isObj := errors.AsType[*AttrEditObjection](err)
			de, isDE := errors.AsType[*displayableError](err)
			switch {
			case tt.wantObj:
				if !isObj || !reflect.DeepEqual(obj.Notifications, tt.objections) {
					t.Errorf("apply() error = %v, want objection %v", err, tt.objections)
				}
			case tt.wantErrID != "":
				if !isDE || de.ID() != tt.wantErrID {
					t.Errorf("apply() error = %v, want displayable error with ID %q", err, tt.wantErrID)
				}
			case tt.wantErr != nil:
				if !errors.Is(err, tt.wantErr) {
					t.Errorf("apply() error = %v, want %v", err, tt.wantErr)
				}
			case err != nil:
				t.Errorf("apply() error = %v, want none", err)
			}

			// Check the after-update event and the values
			if !reflect.DeepEqual(fired, tt.wantFired) {
				t.Errorf("apply() fired after-update with %v, want %v", fired, tt.wantFired)
			}
			if !reflect.DeepEqual(store.vals, tt.wantVals) {
				t.Errorf("apply() left values %v, want %v", store.vals, tt.wantVals)
			}
			if tt.wantFired == nil && store.sets > 0 {
				t.Errorf("apply() called Set() %d times, want none", store.sets)
			}
		})
	}
}
