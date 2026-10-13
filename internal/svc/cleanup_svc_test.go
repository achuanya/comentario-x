package svc

import (
	"testing"
	"time"

	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/util"
)

// newTestCleanupService returns a cleanup service whose cleaners never touch the database: their intervals outlive any
// test run, and the tests only ever resume the service, which postpones the first run until the interval has elapsed
func newTestCleanupService() *cleanupService {
	svc := &cleanupService{}
	svc.cl = []*cleaner{
		newCleaner("first", "%d", time.Hour, func(*cleaner) persistence.Executable { panic("cleaner must not run") }),
		newCleaner("second", "%d", time.Hour, func(*cleaner) persistence.Executable { panic("cleaner must not run") }),
	}
	return svc
}

func TestCleanupServiceShutdownIdle(t *testing.T) {
	// Shutting a service that was never started down must be a no-op rather than a block on the stop channel
	newTestCleanupService().Shutdown()
}

func TestCleanupServiceRestart(t *testing.T) {
	svc := newTestCleanupService()

	// Cycle the service a few times: every restart must recreate the stop channels, or the leftover signal from the
	// previous shutdown would stop the cleaners the moment they come up
	for i := range 3 {
		if err := svc.Resume(); err != nil {
			t.Fatalf("Resume() #%d failed: %v", i, err)
		}
		if !svc.Active() {
			t.Fatalf("Active() = false after Resume() #%d, want true", i)
		}

		// Let the startup routine get past the first cleaner, so that a shutdown lands in the middle of it
		time.Sleep(50 * time.Millisecond)

		svc.Shutdown()
		if svc.Active() {
			t.Fatalf("Active() = true after Shutdown() #%d, want false", i)
		}

		// A second shutdown must not block
		svc.Shutdown()
	}
}

func TestCleaner_runRepeatsFullBatches(t *testing.T) {
	db := newAuditTestDB(t)
	now := time.Now().UTC()
	insertAuditTestEntries(t, db, now.Add(-400*util.OneDay), now.Add(-399*util.OneDay), now.Add(-398*util.OneDay), now.Add(-397*util.OneDay), now.Add(-396*util.OneDay))
	kept := insertAuditTestEntries(t, db, now)

	// One run gets through all the stale entries, two at a time
	c := newCleaner("audit", "%d", time.Hour, func(cl *cleaner) persistence.Executable {
		return stmtDeleteStaleAuditEntries(db, now.Add(-util.AuditRetention), uint(cl.batch))
	}).withBatch(2)
	if total, err := c.run(); err != nil {
		t.Fatalf("run() error = %v", err)
	} else if total != 5 {
		t.Errorf("run() = %d, want 5", total)
	}
	if got := auditTestEntryIDs(t, db); len(got) != 1 || got[0] != kept[0] {
		t.Errorf("kept entries %v, want %v", got, kept)
	}
}

func TestCleaner_runStopsBetweenBatches(t *testing.T) {
	db := newAuditTestDB(t)
	now := time.Now().UTC()
	insertAuditTestEntries(t, db, now.Add(-400*util.OneDay), now.Add(-399*util.OneDay), now.Add(-398*util.OneDay))

	// With a stop pending, the run ends after the batch it's on, and leaves the signal for the cleaner loop
	c := newCleaner("audit", "%d", time.Hour, func(cl *cleaner) persistence.Executable {
		return stmtDeleteStaleAuditEntries(db, now.Add(-util.AuditRetention), uint(cl.batch))
	}).withBatch(2)
	c.stop <- true
	if total, err := c.run(); err != nil {
		t.Fatalf("run() error = %v", err)
	} else if total != 2 {
		t.Errorf("run() = %d, want 2", total)
	}
	if len(c.stop) != 1 {
		t.Error("run() consumed the stop signal")
	}
	if got := auditTestEntryIDs(t, db); len(got) != 1 {
		t.Errorf("kept %d entries, want 1", len(got))
	}
}
