package svc

import "testing"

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
