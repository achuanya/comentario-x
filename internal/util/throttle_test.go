package util

import (
	"maps"
	"testing"
	"time"
)

func TestThrottle_Allow(t *testing.T) {
	t0 := time.Date(2026, 10, 15, 12, 0, 0, 0, time.UTC)
	th := NewThrottle[string, string](time.Minute)

	// The per-key cap is per key: exhausting it on one leaves the other ones alone
	for i := range 2 {
		if !th.Allow("a", "x", 2, 5, t0) {
			t.Errorf("Allow() = false for operation %d, want true", i+1)
		}
	}
	if th.Allow("a", "x", 2, 5, t0) {
		t.Error("Allow() = true past the per-key cap, want false")
	}
	if th.Allow("a", "y", 2, 5, t0) {
		t.Error("Allow() = true past the per-key cap with another tag, want false")
	}

	// A held back operation doesn't count, so the remaining budget is all there for other keys
	for _, key := range []string{"b", "b", "c"} {
		if !th.Allow(key, "x", 2, 5, t0.Add(30*time.Second)) {
			t.Errorf("Allow() = false for %s within the caps, want true", key)
		}
	}

	// The total cap is now reached, so even a fresh key is held back
	if th.Allow("d", "x", 2, 5, t0.Add(59*time.Second)) {
		t.Error("Allow() = true past the total cap, want false")
	}

	// The window runs out after its length, starting afresh
	if !th.Allow("a", "x", 2, 5, t0.Add(time.Minute)) {
		t.Error("Allow() = false in the next window, want true")
	}
	if len(th.perKey) != 1 {
		t.Errorf("perKey has %d keys in a new window, want 1", len(th.perKey))
	}

	// A non-positive cap switches it off
	for range 100 {
		if !th.Allow("a", "x", 0, 0, t0.Add(time.Minute)) {
			t.Fatal("Allow() = false with the caps switched off, want true")
		}
	}
	if !th.Allow("a", "x", 0, 102, t0.Add(time.Minute)) {
		t.Error("Allow() = false with the per-key cap switched off, want true")
	}
	if !th.Allow("a", "x", 103, 0, t0.Add(time.Minute)) {
		t.Error("Allow() = false with the total cap switched off, want true")
	}
}

func TestThrottle_TakeHeld(t *testing.T) {
	t0 := time.Date(2026, 10, 15, 12, 0, 0, 0, time.UTC)
	t1 := t0.Add(15 * time.Minute)
	th := NewThrottle[string, string](time.Minute)
	th.Reset(t0)

	// Nothing held back means no tally
	th.Allow("a", "x", 1, 0, t0)
	if since, held := th.TakeHeld(t0); since != t0 || held != nil {
		t.Errorf("TakeHeld() = %v, %v, want %v, nil", since, held, t0)
	}

	// The tally is per tag, and spans windows
	th.Allow("a", "x", 1, 0, t0)
	th.Allow("a", "y", 1, 0, t0)
	th.Allow("a", "x", 1, 0, t0.Add(2*time.Minute))
	th.Allow("a", "x", 1, 0, t0.Add(2*time.Minute))
	since, held := th.TakeHeld(t1)
	if want := map[string]int{"x": 2, "y": 1}; since != t0 || !maps.Equal(held, want) {
		t.Errorf("TakeHeld() = %v, %v, want %v, %v", since, held, t0, want)
	}

	// The next tally starts afresh
	if since, held := th.TakeHeld(t1); since != t1 || held != nil {
		t.Errorf("TakeHeld() = %v, %v, want %v, nil", since, held, t1)
	}
}

func TestThrottle_Reset(t *testing.T) {
	t0 := time.Date(2026, 10, 15, 12, 0, 0, 0, time.UTC)
	th := NewThrottle[string, string](time.Minute)
	th.Allow("a", "x", 1, 1, t0)
	th.Allow("a", "x", 1, 1, t0)

	// Resetting discards both the window and the tally
	th.Reset(t0)
	if since, held := th.TakeHeld(t0); since != t0 || held != nil {
		t.Errorf("TakeHeld() after Reset() = %v, %v, want %v, nil", since, held, t0)
	}
	if !th.Allow("a", "x", 1, 1, t0) {
		t.Error("Allow() = false after Reset(), want true")
	}
}
