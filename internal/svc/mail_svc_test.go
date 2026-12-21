package svc

import (
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/data"
)

// useTestI18nService substitutes the global i18n service with one preloaded with the test messages, restoring the
// original afterwards
func useTestI18nService(t *testing.T) {
	t.Helper()
	sm := Services.(*serviceManager)
	orig := sm.i18nSvc
	sm.i18nSvc = newTestI18nService(t)
	t.Cleanup(func() { sm.i18nSvc = orig })
}

func Test_newSiteMailBrand(t *testing.T) {
	tests := []struct {
		name     string
		domain   data.Domain
		want     mailBrand
		wantHost mailBrand // Expected from newSiteHostMailBrand()
	}{
		{
			name:     "with name",
			domain:   data.Domain{Name: "My blog", Host: "example.com", IsHTTPS: true},
			want:     mailBrand{fromName: "example.com", prefix: "My blog", siteName: "My blog", siteHost: "example.com", siteURL: "https://example.com"},
			wantHost: mailBrand{fromName: "example.com", siteName: "example.com", siteURL: "https://example.com"},
		},
		{
			name:     "without name",
			domain:   data.Domain{Host: "example.com:8080"},
			want:     mailBrand{fromName: "example.com:8080", prefix: "example.com:8080", siteName: "example.com:8080", siteURL: "http://example.com:8080"},
			wantHost: mailBrand{fromName: "example.com:8080", siteName: "example.com:8080", siteURL: "http://example.com:8080"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := newSiteMailBrand(&tt.domain); *got != tt.want {
				t.Errorf("newSiteMailBrand() = %+v, want %+v", *got, tt.want)
			}
			if got := newSiteHostMailBrand(&tt.domain); *got != tt.wantHost {
				t.Errorf("newSiteHostMailBrand() = %+v, want %+v", *got, tt.wantHost)
			}
		})
	}
}

func Test_pluginMailData(t *testing.T) {
	useTestI18nService(t)
	recipient := &intf.User{ID: uuid.New(), Email: "sub@example.com", Name: "Sub Scriber", LangID: "de"}
	tests := []struct {
		name        string
		mail        *intf.Mail
		wantSubject string
		wantData    map[string]any
		wantErr     bool
	}{
		{
			name:    "no mail at all",
			wantErr: true,
		},
		{
			name:    "no recipient",
			mail:    &intf.Mail{Subject: intf.NewMsg("plugHole")},
			wantErr: true,
		},
		{
			name: "translated in the recipient's language, with the plugin's own namespace",
			mail: &intf.Mail{
				Recipient:  recipient,
				Subject:    intf.NewMsg("plugHole"),
				Paragraphs: []*intf.Msg{intf.NewMsg("actionCancel"), intf.NewMsg("plugHole")},
				Reason:     intf.NewMsg("actionCancel"),
			},
			wantSubject: "Ein Loch stopfen",
			wantData: map[string]any{
				"ActionButton": "",
				"ActionURL":    "",
				"EmailReason":  "Nö",
				"Paragraphs":   []string{"Nö", "Ein Loch stopfen"},
				"UserName":     "Sub Scriber",
			},
		},
		{
			name: "a message the plugin doesn't translate falls back to the default language",
			mail: &intf.Mail{
				Recipient:  recipient,
				Subject:    intf.NewMsg("duckTape"),
				Paragraphs: []*intf.Msg{},
			},
			wantSubject: "Duct tape",
			wantData: map[string]any{
				"ActionButton": "",
				"ActionURL":    "",
				"EmailReason":  "",
				"Paragraphs":   []string{},
				"UserName":     "Sub Scriber",
			},
		},
		{
			name: "the action becomes a button, and an omitted message stays empty",
			mail: &intf.Mail{
				Recipient: recipient,
				Subject:   intf.NewMsg("plugHole"),
				Action:    &intf.MailAction{Label: intf.NewMsg("actionCancel"), URL: "https://example.com/sub"},
			},
			wantSubject: "Ein Loch stopfen",
			wantData: map[string]any{
				"ActionButton": "Nö",
				"ActionURL":    "https://example.com/sub",
				"EmailReason":  "",
				"Paragraphs":   []string{},
				"UserName":     "Sub Scriber",
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			subject, data, err := pluginMailData(testPluginID, tt.mail)
			if (err != nil) != tt.wantErr {
				t.Errorf("pluginMailData() error = %v, wantErr %v", err, tt.wantErr)
				return
			}
			if tt.wantErr {
				return
			}
			if subject != tt.wantSubject {
				t.Errorf("pluginMailData() subject = %q, want %q", subject, tt.wantSubject)
			}
			if !reflect.DeepEqual(data, tt.wantData) {
				t.Errorf("pluginMailData() data = %#v, want %#v", data, tt.wantData)
			}
		})
	}
}

func Test_pluginMailData_messageParams(t *testing.T) {
	useTestI18nService(t)
	m := &intf.Mail{
		Recipient:  &intf.User{ID: uuid.New(), Email: "x@example.com", LangID: "en"},
		Subject:    intf.NewMsg("holeCount").WithParams("Host", "example.com", "Holes", 3),
		Paragraphs: []*intf.Msg{intf.NewMsg("appOnly")},
	}
	subject, data, err := pluginMailData(testPluginID, m)
	if err != nil {
		t.Fatalf("pluginMailData() error = %v", err)
	}

	// The parameters land in the translation, each where its name is used
	if want := "example.com has 3 holes"; subject != want {
		t.Errorf("pluginMailData() subject = %q, want %q", subject, want)
	}

	// The app's own message IDs are not the plugin's: an ID the app has and the plugin doesn't resolves to no message
	// at all rather than quietly picking up the app's translation
	if pp := data["Paragraphs"].([]string); pp[0] == "App only" {
		t.Errorf("pluginMailData() paragraph = %q, which is the app's own message, not the plugin's", pp[0])
	}
}

// Test_pluginMailData_missingParam verifies a parameter the message asks for and the call site doesn't give is
// visible rather than silent. text/template renders it as "<no value>", which is what a spec asserting on a rendered
// mail can look for
func Test_pluginMailData_missingParam(t *testing.T) {
	useTestI18nService(t)
	m := &intf.Mail{
		Recipient: &intf.User{ID: uuid.New(), Email: "x@example.com", LangID: "en"},
		// holeCount takes Host and Holes; this gives it neither by the right name
		Subject: intf.NewMsg("holeCount").WithParams("host", "example.com"),
	}
	subject, _, err := pluginMailData(testPluginID, m)
	if err != nil {
		t.Fatalf("pluginMailData() error = %v", err)
	}
	if !strings.Contains(subject, "<no value>") {
		t.Errorf("pluginMailData() subject = %q, want it to show the parameters it never got", subject)
	}
}

func Test_pluginMailID(t *testing.T) {
	tests := []struct {
		name string
		m    *intf.Mail
		want string
	}{
		{"subject   ", &intf.Mail{Subject: intf.NewMsg("mailHello")}, "acme:mailHello"},
		{"no subject", &intf.Mail{}, "acme:"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := pluginMailID("acme", tt.m); got != tt.want {
				t.Errorf("pluginMailID() = %q, want %q", got, tt.want)
			}
		})
	}
}
