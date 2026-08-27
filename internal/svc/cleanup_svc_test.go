package svc

import (
	"testing"
	"time"

	"gitlab.com/comentario/comentario/internal/persistence"
)

// newTestCleanupService returns a cleanup service whose cleaners never touch the database: their intervals outlive any
// test run, and the tests only ever resume the service, which postpones the first run until the interval has elapsed
func newTestCleanupService() *cleanupService {
	svc := &cleanupService{}
	svc.cl = []*cleaner{
		newCleaner("first", "%d", time.Hour, func() persistence.Executable { panic("cleaner must not run") }),
		newCleaner("second", "%d", time.Hour, func() persistence.Executable { panic("cleaner must not run") }),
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
