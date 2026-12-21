package util

import (
	"bytes"
	"net/mail"
	"testing"
)

func Test_smtpMailer_composeMessage_From(t *testing.T) {
	tests := []struct {
		name      string
		emailFrom string
		fromName  string
		wantAddr  string
		wantName  string
	}{
		{"address only      ", "noreply@example.com", "", "noreply@example.com", "Comentario"},
		{"angle address only", "<noreply@example.com>", "", "noreply@example.com", "Comentario"},
		{"ASCII name        ", "Acme Comments <noreply@example.com>", "", "noreply@example.com", "Acme Comments"},
		{"quoted ASCII name ", `"Comentario, the engine" <noreply@example.com>`, "", "noreply@example.com", "Comentario, the engine"},
		{"non-ASCII name    ", "Коментаріо <noreply@example.com>", "", "noreply@example.com", "Коментаріо"},
		{"encoded name      ", "=?UTF-8?q?Coment=C3=A1rio?= <noreply@example.com>", "", "noreply@example.com", "Comentário"},
		{"override, no name ", "noreply@example.com", "example.org", "noreply@example.com", "example.org"},
		{"override, name    ", "Comentario <noreply@example.com>", "example.org:8080", "noreply@example.com", "example.org:8080"},
		{"override, special ", "Comentario <noreply@example.com>", `Foo, "Bar" <evil@example.org>`, "noreply@example.com", `Foo, "Bar" <evil@example.org>`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			from, err := mail.ParseAddress(tt.emailFrom)
			if err != nil {
				t.Fatalf("mail.ParseAddress() failed: %v", err)
			}

			// Render the message
			m := &smtpMailer{emailFrom: from}
			var buf bytes.Buffer
			if _, err := m.composeMessage(tt.fromName, "", "john@example.com", "Hi", "<p>Hi</p>", nil).WriteTo(&buf); err != nil {
				t.Fatalf("WriteTo() failed: %v", err)
			}

			// Parse the rendered message back and check the From header
			msg, err := mail.ReadMessage(&buf)
			if err != nil {
				t.Fatalf("mail.ReadMessage() failed: %v", err)
			}
			got, err := msg.Header.AddressList("From")
			if err != nil {
				t.Fatalf("failed to parse From header %q: %v", msg.Header.Get("From"), err)
			}
			if len(got) != 1 {
				t.Fatalf("From header contains %d addresses, want 1", len(got))
			}
			if got[0].Address != tt.wantAddr {
				t.Errorf("From address = %q, want %q", got[0].Address, tt.wantAddr)
			}
			if got[0].Name != tt.wantName {
				t.Errorf("From name = %q, want %q", got[0].Name, tt.wantName)
			}
		})
	}
}
