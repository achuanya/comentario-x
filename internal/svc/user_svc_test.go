package svc

import (
	"errors"
	"testing"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
)

// errEventRecorded is what recordingPluginManager answers every event with, so that the operation firing it stops there,
// before it reaches the database
var errEventRecorded = errors.New("event recorded")

// recordingPluginManager is a PluginManager that is always active, and records the events it's handed instead of
// passing them on to any plugin. Only the methods an event-firing operation calls are implemented
type recordingPluginManager struct {
	PluginManager
	events []any // Events handed to the manager, in the order they came in
}

func (pm *recordingPluginManager) Active() bool {
	return true
}

func (pm *recordingPluginManager) HandleEvent(event any, _ *persistence.DatabaseTx) error {
	pm.events = append(pm.events, event)
	return errEventRecorded
}

// useRecordingPluginManager substitutes the global plugin manager with a recording one, restoring the original
// afterwards
func useRecordingPluginManager(t *testing.T) *recordingPluginManager {
	t.Helper()
	sm := Services.(*serviceManager)
	orig := sm.plugMgr
	pm := &recordingPluginManager{}
	sm.plugMgr = pm
	t.Cleanup(func() { sm.plugMgr = orig })
	return pm
}

func TestUserService_UpdateBanned_eventCarriesActor(t *testing.T) {
	root := &data.User{ID: uuid.New(), Email: "root@example.com", IsSuperuser: true}
	crid := uuid.New()
	tests := []struct {
		name  string
		actor *data.User
		crid  *uuid.UUID
		ban   bool
	}{
		{"ban by a user        ", root, &crid, true},
		{"unban by a user      ", root, &crid, false},
		{"ban, no request      ", root, nil, true},
		{"ban by nobody known  ", nil, nil, true},
		{"unban by nobody known", nil, nil, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pm := useRecordingPluginManager(t)
			u := &data.User{ID: uuid.New(), Email: "bad@example.com", Banned: !tt.ban}

			// The recording manager stops the operation once the event is fired, which is all that's tested here
			svc := &userService{}
			if tt.actor != nil {
				svc.WithActor(tt.actor, tt.crid)
			}
			if err := svc.UpdateBanned(u, tt.ban); !errors.Is(err, errEventRecorded) {
				t.Fatalf("UpdateBanned() error = %v, want the event fired", err)
			}

			// Exactly one event, a ban status one, about the user in question
			if len(pm.events) != 1 {
				t.Fatalf("UpdateBanned() fired %d events, want 1", len(pm.events))
			}
			e, ok := pm.events[0].(*plugin.UserBanStatusEvent)
			if !ok {
				t.Fatalf("UpdateBanned() fired %T, want *plugin.UserBanStatusEvent", pm.events[0])
			}
			if got := e.User(); got == nil || got.ID != u.ID || got.Banned != tt.ban {
				t.Errorf("event user = %+v, want ID=%s with Banned=%v", got, u.ID, tt.ban)
			}

			// The actor is the user the service acts on behalf of, if any
			switch got := e.Actor(); {
			case tt.actor == nil && got != nil:
				t.Errorf("event actor = %+v, want nil", got)
			case tt.actor != nil && (got == nil || got.ID != tt.actor.ID):
				t.Errorf("event actor = %+v, want ID=%s", got, tt.actor.ID)
			}

			// So is the correlation ID of the request it acts in
			if got := e.CorrelationID(); got != tt.crid {
				t.Errorf("event correlation ID = %v, want %v", got, tt.crid)
			}
		})
	}
}
