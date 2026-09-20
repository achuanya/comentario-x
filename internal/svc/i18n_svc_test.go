package svc

import (
	"slices"
	"strings"
	"testing"

	"github.com/nicksnyder/go-i18n/v2/i18n"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/util"
	"golang.org/x/text/language"
)

// testPluginID is the ID of the plugin contributing testPluginMsgFiles
const testPluginID = "duct-tape"

// testMsgFile stands in for a translation file: just like with the real ones, its name determines the language
type testMsgFile struct {
	name    string // File name, such as "en.yaml"
	content string // YAML message list
}

// testAppMsgFiles stand in for Comentario's own translation files
var testAppMsgFiles = []testMsgFile{
	{"en.yaml", "- {id: actionCancel, translation: 'Cancel'}\n" +
		"- {id: appOnly, translation: 'App only'}\n"},
	{"de.yaml", "- {id: actionCancel, translation: 'Abbrechen'}\n" +
		"- {id: appOnly, translation: 'Nur die App'}\n"},
	{"zh-Hans.yaml", "- {id: actionCancel, translation: '取消'}\n" +
		"- {id: appOnly, translation: '仅限应用'}\n"},
}

// testPluginMsgFiles stand in for the translation files contributed by the testPluginID plugin. Both en.yaml and de.yaml
// collide with the app's actionCancel; duckTape is only translated into English, and fr.yaml brings in a language the
// app itself doesn't have
var testPluginMsgFiles = []testMsgFile{
	{"en.yaml", "- {id: actionCancel, translation: 'Nope'}\n" +
		"- {id: plugHole, translation: 'Plug a hole'}\n" +
		"- {id: duckTape, translation: 'Duct tape'}\n" +
		"- {id: holeCount, translation: '{{ .Host }} has {{ .Holes }} holes'}\n"},
	{"de.yaml", "- {id: actionCancel, translation: 'Nö'}\n" +
		"- {id: plugHole, translation: 'Ein Loch stopfen'}\n"},
	{"fr.yaml", "- {id: plugHole, translation: 'Boucher un trou'}\n"},
}

// newTestI18nService creates an i18nService preloaded with testAppMsgFiles and testPluginMsgFiles, mimicking what
// Init() does, except for filling in the messages missing from a language, which stays out of the picture here
func newTestI18nService(t *testing.T) *i18nService {
	t.Helper()
	svc := newI18nService()
	svc.bundle = i18n.NewBundle(util.DefaultLanguage)
	for format, f := range i18nUnmarshalFuncs {
		svc.bundle.RegisterUnmarshalFunc(format, f)
	}

	// Load the app's own messages the way scanDir() does
	for _, f := range testAppMsgFiles {
		mf, err := svc.bundle.ParseMessageFileBytes([]byte(f.content), f.name)
		if err != nil {
			t.Fatalf("failed to parse app message file %q: %v", f.name, err)
		}
		svc.addMessageFile(mf)
	}

	// Merge the plugin's messages, using the same artificial path spec as Init() does
	for _, f := range testPluginMsgFiles {
		p := "{plugin:" + testPluginID + "}/resources/i18n/" + f.name
		if err := svc.mergeMessages(testPluginID, []byte(f.content), p); err != nil {
			t.Fatalf("mergeMessages(%q) error = %v", p, err)
		}
	}

	// Sort the languages, the default one first, so that it also serves as the matcher's fallback
	slices.SortFunc(svc.tags, func(a, b language.Tag) int {
		if a == util.DefaultLanguage {
			return -1
		} else if b == util.DefaultLanguage {
			return 1
		}
		return strings.Compare(a.String(), b.String())
	})
	svc.beMatcher = language.NewMatcher(svc.tags)

	// Identify the fallback localizer
	loc, ok := svc.locs[util.DefaultLanguage.String()]
	if !ok {
		t.Fatalf("unable to find localizer for language %q", util.DefaultLanguage)
	}
	svc.defLoc = loc
	return svc
}

func TestI18nService_mergeMessages_namespacesIDs(t *testing.T) {
	svc := newTestI18nService(t)
	tests := []struct {
		name string
		lang string
		id   string
		want string
	}{
		{"App message survives the collision (en)     ", "en", "actionCancel", "Cancel"},
		{"App message survives the collision (de)     ", "de", "actionCancel", "Abbrechen"},
		{"App message is left alone (zh-Hans)         ", "zh-Hans", "actionCancel", "取消"},
		{"Colliding plugin message is namespaced (en) ", "en", testPluginID + ":actionCancel", "Nope"},
		{"Colliding plugin message is namespaced (de) ", "de", testPluginID + ":actionCancel", "Nö"},
		{"Plugin message is namespaced (en)           ", "en", testPluginID + ":plugHole", "Plug a hole"},
		{"Plugin message is namespaced (de)           ", "de", testPluginID + ":plugHole", "Ein Loch stopfen"},
		{"Plugin message is namespaced (fr)           ", "fr", testPluginID + ":plugHole", "Boucher un trou"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if mm, _ := svc.Messages(tt.lang); mm[tt.id] != tt.want {
				t.Errorf("Messages(%q)[%q] = %q, want %q", tt.lang, tt.id, mm[tt.id], tt.want)
			}
			// The same ID must resolve through the bundle, too
			if got := svc.Translate(tt.lang, tt.id); got != tt.want {
				t.Errorf("Translate(%q, %q) = %q, want %q", tt.lang, tt.id, got, tt.want)
			}
		})
	}
}

func TestI18nService_mergeMessages_hidesBarePluginIDs(t *testing.T) {
	svc := newTestI18nService(t)
	for _, lang := range []string{"en", "de", "fr", "zh-Hans"} {
		t.Run(lang, func(t *testing.T) {
			mm, _ := svc.Messages(lang)
			for _, id := range []string{"plugHole", "duckTape"} {
				if _, ok := mm[id]; ok {
					t.Errorf("Messages(%q) contains the plugin's un-namespaced ID %q", lang, id)
				}
			}
		})
	}
}

func TestI18nService_mergeMessages_addsPluginLanguage(t *testing.T) {
	svc := newTestI18nService(t)

	// French only comes from the plugin, so it must have been registered as an interface language of its own
	if !svc.IsInterfaceLang("fr") {
		t.Error("IsInterfaceLang(\"fr\") = false, want true")
	}
	if want := []language.Tag{language.English, language.German, language.French, language.SimplifiedChinese}; !slices.Equal(svc.LangTags(), want) {
		t.Errorf("LangTags() = %v, want %v", svc.LangTags(), want)
	}
}

func TestI18nService_Translate_unknownLangUsesDefault(t *testing.T) {
	svc := newTestI18nService(t)
	tests := []struct {
		name string
		id   string
		want string
	}{
		{"App message   ", "actionCancel", "Cancel"},
		{"Plugin message", testPluginID + ":plugHole", "Plug a hole"},
	}
	for _, tt := range tests {
		// Nobody translated anything into Japanese, so it resolves to the default language as a whole
		t.Run(tt.name, func(t *testing.T) {
			if got := svc.Translate("ja", tt.id); got != tt.want {
				t.Errorf("Translate(%q, %q) = %q, want %q", "ja", tt.id, got, tt.want)
			}
		})
	}
}

func TestI18nService_Translate_fallsBackToDefaultLang(t *testing.T) {
	svc := newTestI18nService(t)
	tests := []struct {
		name string
		lang string
		id   string
		want string
	}{
		// The message is missing from the requested language, but present in the default one: go-i18n hands out that
		// translation alongside a "not found" error, and Translate() is to prefer it over the error. NB: Init() only
		// papers over the gaps in the Messages() maps, the bundle keeps them
		{"Plugin message untranslated in de      ", "de", testPluginID + ":duckTape", "Duct tape"},
		{"App message absent from the plugin's fr", "fr", "actionCancel", "Cancel"},
		{"Plugin message absent from zh-Hans     ", "zh-Hans", testPluginID + ":plugHole", "Plug a hole"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := svc.Translate(tt.lang, tt.id); got != tt.want {
				t.Errorf("Translate(%q, %q) = %q, want %q", tt.lang, tt.id, got, tt.want)
			}
		})
	}
}

func TestI18nService_Translate_unknownID(t *testing.T) {
	svc := newTestI18nService(t)

	// A message that exists in no language at all still yields an error string
	for _, lang := range []string{"en", "de", "fr", "zh-Hans", "ja"} {
		t.Run(lang, func(t *testing.T) {
			got := svc.Translate(lang, "noSuchMessage")
			if !strings.HasPrefix(got, "!") || !strings.Contains(got, "noSuchMessage") {
				t.Errorf("Translate(%q, %q) = %q, want an error mentioning the message ID", lang, "noSuchMessage", got)
			}
		})
	}
}

func TestI18nService_Messages_picksBestLang(t *testing.T) {
	svc := newTestI18nService(t)
	tests := []struct {
		name string
		lang string
		want string
	}{
		{"Exact match                     ", "de", "de"},
		{"Regional variant of the app lang", "de-AT", "de"},
		{"Regional variant of plugin lang ", "fr-CA", "fr"},
		{"Script variant                  ", "zh", "zh-Hans"},
		{"Unsupported language            ", "ja", "en"},
		{"Gibberish                       ", "!?", "en"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			mm, lang := svc.Messages(tt.lang)
			if lang != tt.want {
				t.Errorf("Messages(%q) language = %q, want %q", tt.lang, lang, tt.want)
			}
			if mm == nil {
				t.Errorf("Messages(%q) returned no messages", tt.lang)
			}
		})
	}
}

func TestI18nService_TranslatePluginMsg(t *testing.T) {
	svc := newTestI18nService(t)
	tests := []struct {
		name string
		lang string
		msg  *intf.Msg
		want string
	}{
		{"No message at all          ", "en", nil, ""},
		{"Empty ID is an omitted msg ", "en", &intf.Msg{}, ""},
		{"Plugin's own namespace (en)", "en", intf.NewMsg("actionCancel"), "Nope"},
		{"Plugin's own namespace (de)", "de", intf.NewMsg("actionCancel"), "Nö"},
		{"Falls back to the def. lang", "fr", intf.NewMsg("duckTape"), "Duct tape"},
		{"Parameters are interpolated", "en", intf.NewMsg("holeCount").WithParams("Host", "example.com", "Holes", 3), "example.com has 3 holes"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := svc.TranslatePluginMsg(tt.lang, testPluginID, tt.msg); got != tt.want {
				t.Errorf("TranslatePluginMsg(%q, %v) = %q, want %q", tt.lang, tt.msg, got, tt.want)
			}
		})
	}
}
