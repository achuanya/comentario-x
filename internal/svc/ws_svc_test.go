package svc

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"gitlab.com/comentario/comentario/internal/config"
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

func Test_webSocketsService_Shutdown_disconnectsClients(t *testing.T) {
	defer func(n int64) { config.ServerConfig.LiveUpdate.MaxClients = n }(config.ServerConfig.LiveUpdate.MaxClients)
	config.ServerConfig.LiveUpdate.MaxClients = 10

	svc := newWebSocketsService()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := svc.Add(w, r); err != nil {
			t.Errorf("Add() failed: %v", err)
		}
	}))
	defer srv.Close()

	// Take the goroutine baseline before the service's worker starts, as that one also has to exit on shutdown
	baseline := runtime.NumGoroutine()
	if err := svc.Run(); err != nil {
		t.Fatalf("Run() failed: %v", err)
	}

	// Connect a client and wait until it's registered
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatalf("Dial() failed: %v", err)
	}
	//goland:noinspection GoUnhandledErrorResult
	defer conn.Close()
	waitFor(t, "client registration", func() bool { return svc.numClients.Load() == 1 })

	// On shutdown, the client must get disconnected
	svc.Shutdown()
	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, websocket.CloseNoStatusReceived) {
		t.Errorf("ReadMessage() after Shutdown() = %v, want a close", err)
	}
	if n := svc.numClients.Load(); n != 0 {
		t.Errorf("numClients after Shutdown() = %d, want 0", n)
	}

	// The worker and the client's server-side reader and writer must all exit rather than hang on the unregister channel
	waitFor(t, "client goroutines to exit", func() bool { return runtime.NumGoroutine() <= baseline })
}

// waitFor polls cond until it holds, failing the test if it doesn't within 2 seconds
func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	for deadline := time.Now().Add(2 * time.Second); !cond(); {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
