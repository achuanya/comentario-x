package svc

import (
	"testing"
	"time"
)

func Test_webSocketsService_removeClient_twice(t *testing.T) {
	svc := newWebSocketsService()
	c := &wsClient{wss: svc, send: make(chan *wsMsgPayload, 1)}
	svc.numClients.Add(1)
	svc.addClient(c)

	// First removal: evicted, e.g. by sendMessage
	svc.removeClient(c)
	if _, ok := <-c.send; ok {
		t.Error("send channel isn't closed after removal")
	}

	// Second removal, as the client's read loop unregisters it: must neither panic nor decrement the counter again
	svc.removeClient(c)
	if n := svc.numClients.Load(); n != 0 {
		t.Errorf("numClients = %d, want 0", n)
	}
	if len(svc.clients) != 0 {
		t.Errorf("clients has %d entries, want 0", len(svc.clients))
	}
}

func Test_webSocketsService_sendMessage_evictsSlowClient(t *testing.T) {
	svc := newWebSocketsService()
	c := &wsClient{wss: svc, send: make(chan *wsMsgPayload)} // Unbuffered and never read, so it's always "full"
	svc.numClients.Add(1)
	svc.addClient(c)

	svc.sendMessage(&wsMsgPayload{})
	if len(svc.clients) != 0 {
		t.Fatal("slow client wasn't evicted")
	}

	// The client unregistering afterwards must be harmless
	svc.removeClient(c)
	if n := svc.numClients.Load(); n != 0 {
		t.Errorf("numClients = %d, want 0", n)
	}
}

func Test_webSocketsService_warnLimitReached(t *testing.T) {
	svc := newWebSocketsService()

	// The first refusal warns and resets the counter
	svc.warnLimitReached(10)
	if n := svc.numRefused.Load(); n != 0 {
		t.Errorf("after first warning: numRefused = %d, want 0", n)
	}
	first := svc.lastWarned.Load()

	// Refusals within the interval are only counted
	svc.warnLimitReached(10)
	svc.warnLimitReached(10)
	if n := svc.numRefused.Load(); n != 2 {
		t.Errorf("within interval: numRefused = %d, want 2", n)
	}
	if svc.lastWarned.Load() != first {
		t.Error("warned again within the interval")
	}

	// Once the interval has passed, the next refusal warns again, reporting all counted ones
	svc.lastWarned.Store(first - int64(wsLimitWarnEvery))
	svc.warnLimitReached(10)
	if n := svc.numRefused.Load(); n != 0 {
		t.Errorf("after interval: numRefused = %d, want 0", n)
	}
	if svc.lastWarned.Load() < time.Now().Add(-time.Second).UnixNano() {
		t.Error("lastWarned isn't updated after the interval")
	}
}
