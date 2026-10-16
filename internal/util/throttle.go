package util

import (
	"sync"
	"time"
)

// Throttle caps the number of operations over a fixed window, both per key and in total. A window starts with the first
// operation after the previous one has run out. Operations held back are tallied by tag, across windows, until the
// tally is taken with TakeHeld().
//
// The throttle is per process: with n instances, the effective caps are n times the given ones
type Throttle[K, T comparable] struct {
	mu        sync.Mutex
	window    time.Duration // Length of a window
	start     time.Time     // When the current window started; zero if there's none
	total     int           // Number of operations let through in the current window
	perKey    map[K]int     // Number of operations let through in the current window, per key
	held      map[T]int     // Number of operations held back since heldSince, per tag
	heldSince time.Time     // When the tally of held back operations started
}

// NewThrottle returns a new Throttle with the given window length
func NewThrottle[K, T comparable](window time.Duration) *Throttle[K, T] {
	return &Throttle[K, T]{window: window, heldSince: time.Now().UTC()}
}

// Allow registers an operation with the given key and tag, made at the given time, and returns whether it may go ahead.
// A non-positive cap switches that cap off
func (t *Throttle[K, T]) Allow(key K, tag T, maxPerKey, maxTotal int, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()

	// Start a new window if the current one has run out
	if now.Sub(t.start) >= t.window {
		t.start, t.total, t.perKey = now, 0, nil
	}

	// Count the operation only while there's room for it, so that a requester hammering a cap doesn't eat into the
	// budget, nor keep the counter permanently above it
	if maxTotal > 0 && t.total >= maxTotal || maxPerKey > 0 && t.perKey[key] >= maxPerKey {
		if t.held == nil {
			t.held = map[T]int{}
		}
		t.held[tag]++
		return false
	}
	t.total++
	if maxPerKey > 0 {
		if t.perKey == nil {
			t.perKey = map[K]int{}
		}
		t.perKey[key]++
	}
	return true
}

// TakeHeld returns the tally of the operations held back, per tag, along with the time the tally started, and starts a
// new one at the given time. The returned tally is nil if nothing has been held back
func (t *Throttle[K, T]) TakeHeld(now time.Time) (since time.Time, held map[T]int) {
	t.mu.Lock()
	defer t.mu.Unlock()
	since, held = t.heldSince, t.held
	t.heldSince, t.held = now, nil
	return
}

// Reset discards the current window and the tally of held back operations, starting the latter anew at the given time
func (t *Throttle[K, T]) Reset(now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.start, t.total, t.perKey = time.Time{}, 0, nil
	t.heldSince, t.held = now, nil
}
