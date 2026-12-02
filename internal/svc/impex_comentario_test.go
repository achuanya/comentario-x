package svc

import (
	"strings"
	"testing"
)

func TestCommenterV1_avatarURL(t *testing.T) {
	tests := []struct {
		name      string
		avatarURL string
		photo     string
		want      string
	}{
		{"Neither", "", "", ""},
		{"Comentario's field", "https://example.com/a.png", "", "https://example.com/a.png"},
		{"Commento's field", "", "https://example.com/p.png", "https://example.com/p.png"},
		{"Both, Comentario's wins", "https://example.com/a.png", "https://example.com/p.png", "https://example.com/a.png"},
		{"Plain HTTP", "", "http://example.com/p.png", "http://example.com/p.png"},
		{"Commento's placeholder", "", "undefined", ""},
		{"Invalid first, valid second", "undefined", "https://example.com/p.png", "https://example.com/p.png"},
		{"Relative path", "", "/images/p.png", ""},
		{"Other scheme", "", "ftp://example.com/p.png", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &CommenterV1{AvatarURL: tt.avatarURL, Photo: tt.photo}
			if got := c.avatarURL(); got != tt.want {
				t.Errorf("avatarURL() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestCommenterV1_websiteURL(t *testing.T) {
	tests := []struct {
		name       string
		websiteURL string
		link       string
		want       string
	}{
		{"Neither", "", "", ""},
		{"Comentario's field", "https://example.com/", "", "https://example.com/"},
		{"Commento's field", "", "https://example.org/blog", "https://example.org/blog"},
		{"Both, Comentario's wins", "https://example.com/", "https://example.org/", "https://example.com/"},
		{"Commento's placeholder", "", "undefined", ""},
		{"No scheme", "", "example.org", ""},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &CommenterV1{WebsiteURL: tt.websiteURL, Link: tt.link}
			if got := c.websiteURL(); got != tt.want {
				t.Errorf("websiteURL() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestCommenterV1_isAnonymous(t *testing.T) {
	tests := []struct {
		provider string
		want     bool
	}{
		{"anon", true},
		{"commento", false},
		{"github", false},
		{"sso:example.com", false},
		{"", false},
	}
	for _, tt := range tests {
		t.Run(tt.provider, func(t *testing.T) {
			c := &CommenterV1{Provider: tt.provider, Email: "undefined"}
			if got := c.isAnonymous(); got != tt.want {
				t.Errorf("isAnonymous() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestCommenterV1_anonymousName(t *testing.T) {
	tests := []struct {
		name  string
		cName string
		want  string
	}{
		{"Empty", "", ""},
		{"Commento's placeholder", "undefined", ""},
		{"Plain", "Jane", "Jane"},
		{"Surrounding spaces", "  Jane Doe ", "Jane Doe"},
		{"At the limit", strings.Repeat("x", 63), strings.Repeat("x", 63)},
		{"Too long", strings.Repeat("x", 64), strings.Repeat("x", 60) + "…"},
		{"Too long, multibyte", strings.Repeat("я", 40), strings.Repeat("я", 30) + "…"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			c := &CommenterV1{Provider: "anon", Name: tt.cName}
			if got := c.anonymousName(); got != tt.want {
				t.Errorf("anonymousName() = %q, want %q", got, tt.want)
			}
		})
	}
}
