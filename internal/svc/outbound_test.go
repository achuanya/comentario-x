package svc

import (
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"gitlab.com/comentario/comentario/internal/config"
)

func TestOutboundCheckAddress(t *testing.T) {
	tests := []struct {
		ip          string
		wantBlocked bool
	}{
		// Loopback
		{"127.0.0.1", true},
		{"127.255.255.254", true},
		{"::1", true},
		{"::ffff:127.0.0.1", true},
		// Unspecified
		{"0.0.0.0", true},
		{"::", true},
		// RFC 1918
		{"10.0.0.1", true},
		{"172.16.0.1", true},
		{"172.31.255.255", true},
		{"192.168.1.1", true},
		{"::ffff:192.168.1.1", true},
		// IPv6 unique local
		{"fc00::1", true},
		{"fd12:3456:789a::1", true},
		// Link-local
		{"169.254.169.254", true},
		{"fe80::1", true},
		{"::ffff:169.254.169.254", true},
		// Multicast
		{"224.0.0.1", true},
		{"239.255.255.250", true},
		{"ff02::1", true},
		{"ff01::1", true},
		// CGNAT (RFC 6598)
		{"100.64.0.1", true},
		{"100.127.255.255", true},
		{"::ffff:100.64.0.1", true},
		// Public addresses
		{"1.1.1.1", false},
		{"8.8.8.8", false},
		{"93.184.216.34", false},
		{"100.63.255.255", false}, // Just below the CGNAT range
		{"100.128.0.0", false},    // Just above the CGNAT range
		{"172.15.255.255", false}, // Just below the 172.16/12 range
		{"172.32.0.0", false},     // Just above the 172.16/12 range
		{"2606:4700:4700::1111", false},
	}
	for _, tt := range tests {
		t.Run(tt.ip, func(t *testing.T) {
			ip := net.ParseIP(tt.ip)
			if ip == nil {
				t.Fatalf("failed to parse IP %q", tt.ip)
			}
			if blocked := outboundCheckAddress(ip) != ""; blocked != tt.wantBlocked {
				t.Errorf("outboundCheckAddress(%s) blocked = %v, want %v", tt.ip, blocked, tt.wantBlocked)
			}
		})
	}
}

func TestNewGuardedDialer(t *testing.T) {
	// A server on the loopback interface stands in for anything on the server's own network
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	defer srv.Close()

	get := func(allowPrivate bool) error {
		dialer := newGuardedDialer(config.ServerConfig.Webhooks.Timeout, "test target", func() bool { return allowPrivate })
		client := &http.Client{Transport: &http.Transport{DialContext: dialer.DialContext}}
		resp, err := client.Get(srv.URL)
		if err == nil {
			_ = resp.Body.Close()
		}
		return err
	}

	t.Run("blocks a loopback address", func(t *testing.T) {
		err := get(false)
		blocked, ok := errors.AsType[*errTargetBlocked](err)
		if !ok {
			t.Fatalf("got error %v, want an errTargetBlocked", err)
		}
		if msg := blocked.Error(); !strings.HasPrefix(msg, "test target blocked: loopback address") {
			t.Errorf("got message %q", msg)
		}
	})

	t.Run("allows it when private addresses are allowed", func(t *testing.T) {
		if err := get(true); err != nil {
			t.Errorf("got error %v, want none", err)
		}
	})
}

func TestAvatarHTTPClient(t *testing.T) {
	// The redirect makes sure a hop to a blocked address is caught, too
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "/avatar.png", http.StatusFound)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	origPrivate, origE2e := config.ServerConfig.PrivateAvatars, config.ServerConfig.Dev.E2e
	defer func() { config.ServerConfig.PrivateAvatars, config.ServerConfig.Dev.E2e = origPrivate, origE2e }()

	tests := []struct {
		name        string
		private     bool
		e2e         bool
		wantBlocked bool
	}{
		{"Private addresses blocked by default", false, false, true},
		{"Allowed by the operator", true, false, false},
		{"Allowed in end-to-end tests", false, true, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			config.ServerConfig.PrivateAvatars, config.ServerConfig.Dev.E2e = tt.private, tt.e2e
			for _, path := range []string{"/avatar.png", "/redirect"} {
				resp, err := avatarHTTPClient().Get(srv.URL + path)
				if err == nil {
					_ = resp.Body.Close()
				}
				_, blocked := errors.AsType[*errTargetBlocked](err)
				if blocked != tt.wantBlocked {
					t.Errorf("%s: got error %v, want blocked = %v", path, err, tt.wantBlocked)
				}
			}
		})
	}
}

func TestAvatarHTTPClient_redirectLimit(t *testing.T) {
	// An endless redirect loop is cut short
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/loop", http.StatusFound)
	}))
	defer srv.Close()

	orig := config.ServerConfig.PrivateAvatars
	defer func() { config.ServerConfig.PrivateAvatars = orig }()
	config.ServerConfig.PrivateAvatars = true

	_, err := avatarHTTPClient().Get(srv.URL + "/loop")
	if err == nil || !strings.Contains(err.Error(), "stopped after 5 redirects") {
		t.Errorf("got error %v, want the redirects stopped", err)
	}
}
