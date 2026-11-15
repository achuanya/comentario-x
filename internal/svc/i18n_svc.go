package svc

import (
	"fmt"
	"net/http"
	"path"
	"slices"
	"strings"
	"sync"

	"github.com/nicksnyder/go-i18n/v2/i18n"
	"github.com/op/go-logging"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/util"
	"golang.org/x/text/language"
	"gopkg.in/yaml.v3"
)

// I18nService is a service interface for dealing with translations and internationalisation (i18)
type I18nService interface {
	// BestLangFor returns the "best" language for the given language ID from the list of supported interface languages
	BestLangFor(lang string) string
	// FrontendURL returns the complete absolute URL for the given frontend (Admin UI) language and sub-path, with
	// optional query params. If the path is empty, returns the language root path
	FrontendURL(lang, subPath string, queryParams map[string]string) string
	// GuessFrontendUserLanguage tries to identify the most appropriate frontend (Admin UI) language for the user based
	// on the request URL path, the user's language cookie and/or browser preferences, amongst those supported, and
	// returns it as a 2-letter code.
	GuessFrontendUserLanguage(r *http.Request) string
	// HasMessage returns whether a message with the given ID exists. The default language has every message, so
	// that's where it's looked up
	HasMessage(id string) bool
	// Init the service
	Init() error
	// Inited indicates whether the service is initialised
	Inited() bool
	// IsFrontendLang returns whether the provided string is a supported frontend (Admin UI) language
	IsFrontendLang(s string) bool
	// IsFrontendTag returns whether the provided language tag is a supported frontend (Admin UI) language
	IsFrontendTag(tag language.Tag) bool
	// IsInterfaceLang returns whether the provided string is a supported interface (backend + embed) language
	IsInterfaceLang(s string) bool
	// LangTags returns tags of supported interface languages
	LangTags() []language.Tag
	// Messages returns all messages in the form of an ID-indexed map, either for the given language or a fallback, and
	// the actual language the messages are from
	Messages(lang string) (map[string]string, string)
	// Translate translates the provided ID into the given language. Any message parameters are passed as alternating
	// name/value pairs, and the message refers to one by its name: "{{ .Name }}". An odd number of them, or a name that
	// isn't a string, is logged and the offending pair is dropped
	Translate(lang, id string, nameValuePairs ...any) string
	// TranslateMap is Translate with the parameters already in a map
	TranslateMap(lang, id string, params map[string]any) string
	// TranslatePluginMsg translates the given plugin message into the given language, namespacing its ID with the
	// plugin's own, the way the plugin's messages were namespaced when they were merged into the message repository. A
	// nil message, or one with an empty ID, is an omitted message rather than a missing translation, and translates
	// into an empty string
	TranslatePluginMsg(lang, pluginID string, msg *intf.Msg) string
}

//----------------------------------------------------------------------------------------------------------------------

// i18nUnmarshalFuncs maps supported message file formats to the corresponding unmarshalling functions. Plugin messages
// are parsed outside the bundle (see mergeMessages()), so both paths take their formats from here and cannot drift
// apart
var i18nUnmarshalFuncs = map[string]i18n.UnmarshalFunc{"yaml": yaml.Unmarshal}

// newI18nService creates a new I18nService
func newI18nService() *i18nService {
	return &i18nService{
		locs:      make(map[string]*i18n.Localizer),
		msgs:      make(map[string]map[string]string),
		best:      make(map[string]string),
		feMatcher: language.NewMatcher(util.FrontendLanguages),
	}
}

// i18nService is a blueprint I18nService implementation
type i18nService struct {
	bundle    *i18n.Bundle                 // Internationalisation bundle
	defLoc    *i18n.Localizer              // Localizer for the default language
	tags      []language.Tag               // Available language tags
	locs      map[string]*i18n.Localizer   // Map of localizers by the language
	msgs      map[string]map[string]string // Map of messages[ID] by the language
	best      map[string]string            // Map of the "best" interface language for the given language
	bestMu    sync.Mutex                   // Lock for best
	feMatcher language.Matcher             // Frontend language matcher
	beMatcher language.Matcher             // Backend language matcher
}

func (svc *i18nService) BestLangFor(lang string) string {
	svc.bestMu.Lock()
	defer svc.bestMu.Unlock()

	// Check if there's a cached entry available
	if l, ok := svc.best[lang]; ok {
		return l
	}

	// Find the most appropriate language
	l := svc.findBestLangFor(lang)

	// Cache the value so that we don't have to search again
	svc.best[lang] = l
	return l
}

func (svc *i18nService) FrontendURL(lang, subPath string, queryParams map[string]string) string {
	// Make sure the language is correct
	if !svc.IsFrontendLang(lang) {
		lang = util.DefaultLanguage.String()
	}
	return config.ServerConfig.URLFor(fmt.Sprintf("%s/%s", lang, subPath), queryParams)
}

func (svc *i18nService) GuessFrontendUserLanguage(r *http.Request) string {
	// First, analyze the requested path. If it's under a language root, use that language
	if ok, p := config.ServerConfig.PathOfBaseURL(r.URL.Path); ok && len(p) >= 3 && p[2] == '/' && svc.IsFrontendLang(p[0:2]) {
		return p[0:2]
	}

	// Next, try to extract the preferred language from a cookie
	cookieLang := ""
	if c, _ := r.Cookie("lang"); c != nil {
		cookieLang = c.Value
	}

	// Find the best match based on the cookie and/or browser header
	tag, _ := language.MatchStrings(svc.feMatcher, cookieLang, r.Header.Get("Accept-Language"))
	base, _ := tag.Base()
	return base.String()
}

func (svc *i18nService) Init() error {
	logger.Debug("i18nService.Init()")

	// Create a localisation bundle
	svc.bundle = i18n.NewBundle(util.DefaultLanguage)

	// Register available unmarshallers to let bundle read files directly (applies to Comentario's own i18n files)
	for format, f := range i18nUnmarshalFuncs {
		svc.bundle.RegisterUnmarshalFunc(format, f)
	}

	// Iterate and load available translation files
	if err := svc.scanDir("."); err != nil {
		return err
	}

	// Merge all plugin messages into the message repository: iterate plugin configs
	for id, cfg := range Services.PluginManager().PluginConfigs() {
		// Iterate each plugin's messages
		for _, me := range cfg.Messages {
			// Create an artificial path spec that contains plugin ID (so that we can distinguish between message
			// sources). The message parser only looks at the file name and ignores the actual path
			p := fmt.Sprintf("{plugin:%s}/%s", id, strings.TrimPrefix(me.Path, "/"))

			// Merge the plugin's message into the repository
			if err := svc.mergeMessages(id, me.Content, p); err != nil {
				return fmt.Errorf("failed to merge plugin (ID=%q) messages: %w", id, err)
			}
		}
	}

	// Sort translations by language code
	slices.SortFunc(svc.tags, func(a, b language.Tag) int {
		// The default language must always come first
		if a == util.DefaultLanguage {
			return -1
		} else if b == util.DefaultLanguage {
			return 1
		}
		return strings.Compare(a.String(), b.String())
	})

	svc.beMatcher = language.NewMatcher(svc.tags)

	// Identify the fallback localizer
	if loc, ok := svc.locs[util.DefaultLanguage.String()]; !ok {
		return fmt.Errorf("unable to find localizer for language %q", util.DefaultLanguage)
	} else {
		svc.defLoc = loc
	}

	// Make sure every ID present in the default language has a (fallback) message in every other language
	defMM := svc.msgs[util.DefaultLanguage.String()]
	missing := false
	for lang, mm := range svc.msgs {
		// Skip the default language
		if lang == util.DefaultLanguage.String() {
			continue
		}

		// Iterate all messages in the default language
		var missingIDs []string
		for id, msg := range defMM {
			if _, ok := mm[id]; !ok {
				missing = true
				missingIDs = append(missingIDs, id)
				mm[id] = msg
			}
		}

		// Log missing translations: list their IDs if requested, otherwise only their count
		switch {
		case len(missingIDs) == 0:
			// Nothing's missing
		case config.ServerConfig.Logging.MissingI18n:
			if logger.IsEnabledFor(logging.INFO) {
				slices.Sort(missingIDs)
				logger.Infof("Language %q is missing messages with following IDs:", lang)
				for _, id := range missingIDs {
					logger.Infof(" • %s", id)
				}
			}
		default:
			logger.Debugf("Language %q is missing %d message(s)", lang, len(missingIDs))
		}
	}

	// Add a doc link in case there was any missing translation listed
	if missing && config.ServerConfig.Logging.MissingI18n {
		logger.Infof(
			"💡 If you're willing to improve a translation, please refer to %s/en/contributing/i18n/backend/",
			strings.TrimSuffix(config.ServerConfig.BaseDocsURL, "/"))
	}

	// Succeeded
	return nil
}

func (svc *i18nService) Inited() bool {
	return svc.bundle != nil
}

func (svc *i18nService) IsFrontendLang(s string) bool {
	// Search through the available languages to find one whose base matches the string
	for _, t := range util.FrontendLanguages {
		if base, _ := t.Base(); base.String() == s {
			return true
		}
	}
	return false
}

func (svc *i18nService) IsFrontendTag(tag language.Tag) bool {
	return slices.Contains(util.FrontendLanguages, tag)
}

func (svc *i18nService) HasMessage(id string) bool {
	_, ok := svc.msgs[util.DefaultLanguage.String()][id]
	return ok
}

func (svc *i18nService) IsInterfaceLang(s string) bool {
	_, ok := svc.msgs[s]
	return ok
}

func (svc *i18nService) LangTags() []language.Tag {
	return svc.tags
}

func (svc *i18nService) Messages(lang string) (map[string]string, string) {
	l := svc.BestLangFor(lang)
	return svc.msgs[l], l
}

// paramsFromPairs turns alternating name/value pairs into the parameter map a message interpolates from. id only
// names the message in the log, so that a malformed call says which one it was
func paramsFromPairs(id string, pairs []any) map[string]any {
	if len(pairs) == 0 {
		return nil
	}
	params := make(map[string]any, len(pairs)/2)
	for i := 0; i < len(pairs); i += 2 {
		// A trailing name with no value
		if i+1 >= len(pairs) {
			logger.Errorf("i18nService: message %q was given parameter %v with no value", id, pairs[i])
			break
		}

		// A name that isn't one
		name, ok := pairs[i].(string)
		if !ok {
			logger.Errorf("i18nService: message %q was given a parameter name of type %T, want a string", id, pairs[i])
			continue
		}
		params[name] = pairs[i+1]
	}
	return params
}

func (svc *i18nService) Translate(lang, id string, nameValuePairs ...any) string {
	return svc.TranslateMap(lang, id, paramsFromPairs(id, nameValuePairs))
}

func (svc *i18nService) TranslateMap(lang, id string, params map[string]any) string {
	// Find a localizer to use
	loc, ok := svc.locs[svc.BestLangFor(lang)]
	if !ok {
		loc = svc.defLoc
	}

	// Translate. A nil map is passed on as nil rather than as an empty one: a message with no parameters has nothing
	// to interpolate, and text/template is given nothing to interpolate from
	s, err := loc.Localize(&i18n.LocalizeConfig{MessageID: id, TemplateData: params})
	switch {
	// Translated successfully
	case err == nil:
		return s

	// The message is missing from the requested language, but the localizer managed to fall back to the default
	// language (or to a lesser plural form): a translation in the "wrong" language still beats an error message
	case s != "":
		logger.Debugf("i18nService.TranslateMap: using a fallback for message %q in language %q: %v", id, lang, err)
		return s

	// No translation whatsoever
	default:
		return fmt.Sprintf("!%v", err)
	}
}

func (svc *i18nService) TranslatePluginMsg(lang, pluginID string, msg *intf.Msg) string {
	if msg == nil || msg.ID == "" {
		return ""
	}
	return svc.TranslateMap(lang, pluginID+util.PluginMessageIDSeparator+msg.ID, msg.Params)
}

// addMessageFile registers or merges the given message file into the service
func (svc *i18nService) addMessageFile(mf *i18n.MessageFile) {
	// Check if the language is already known
	lang := mf.Tag.String()
	mm := svc.msgs[lang]
	op := "Merged"
	if mm == nil {
		// It's a new language: store the tag and the messages
		svc.tags = append(svc.tags, mf.Tag)
		mm = make(map[string]string, len(mf.Messages))
		svc.msgs[lang] = mm

		// Create a localizer for this language
		svc.locs[lang] = i18n.NewLocalizer(svc.bundle, lang, util.DefaultLanguage.String())
		op = "Loaded"
	}

	// Add the messages from the slice to the map
	for _, m := range mf.Messages {
		mm[m.ID] = m.Other
	}
	logger.Debugf("%s i18n file %q for language %q (%d messages)", op, mf.Path, lang, len(mf.Messages))
}

// findBestLangFor tries to identify the "best" interface language (from the list of supported ones) for the given user
// language
func (svc *i18nService) findBestLangFor(lang string) string {
	// Try to identify the language tag for the requested language
	if tag, _, confidence := svc.beMatcher.Match(language.Make(lang)); confidence >= language.High {
		// The tag is likely identified. Fetch its script and region
		base, script, region := tag.Raw()

		// If there's a direct match, return it
		if l := tag.String(); svc.IsInterfaceLang(l) {
			return l
		}

		// Next, consider a regional variant of the base
		if regionLang, err := language.Compose(base, region); err == nil {
			if l := regionLang.String(); svc.IsInterfaceLang(l) {
				return l
			}
		}

		// Then, a script variant of the base
		if scriptLang, err := language.Compose(base, script); err == nil {
			if l := scriptLang.String(); svc.IsInterfaceLang(l) {
				return l
			}
		}

		// Finally, look up the unaltered base
		if l := base.String(); svc.IsInterfaceLang(l) {
			return l
		}
	}

	// Fall back to the default language in case no better match is identified or language is unknown
	return util.DefaultLanguage.String()
}

// mergeMessages adds all messages from the given YAML-formatted byte buffer, contributed by the plugin with the
// given ID, to the existing messages for that language. The message IDs get namespaced with the plugin ID
func (svc *i18nService) mergeMessages(pluginID string, content []byte, path string) error {
	// Parse the file content. NB: unlike bundle.ParseMessageFileBytes(), this leaves the messages unregistered with the
	// bundle, which lets us rename them first
	mf, err := i18n.ParseMessageFileBytes(content, path, i18nUnmarshalFuncs)
	if err != nil {
		return fmt.Errorf("i18nService.mergeMessages: failed to parse i18n file %q: %w", path, err)
	}

	// Namespace the message IDs with the plugin ID: all plugins share the per-language message set with the app, and
	// whoever is merged last would otherwise silently overwrite a colliding ID
	for _, m := range mf.Messages {
		m.ID = pluginID + util.PluginMessageIDSeparator + m.ID
	}

	// Register the renamed messages with the bundle, so that they are also available for translation
	if err := svc.bundle.AddMessages(mf.Tag, mf.Messages...); err != nil {
		return fmt.Errorf("i18nService.mergeMessages: failed to add messages from i18n file %q: %w", path, err)
	}

	// Merge the file's messages into the existing translations
	svc.addMessageFile(mf)
	return nil
}

// scanDir recursively scans the provided directory and collects translations from found files
func (svc *i18nService) scanDir(dirPath string) error {
	fs, err := config.I18nFS.ReadDir(dirPath)
	if err != nil {
		return fmt.Errorf("failed to read i18n directory: %w", err)
	}

	// Iterate all entries
	for _, f := range fs {
		fp := path.Join(dirPath, f.Name())

		// If it's a directory, dive into it
		if f.IsDir() {
			if err := svc.scanDir(fp); err != nil {
				return err
			}
			continue
		}

		// It's a translation file: load it
		mf, err := svc.bundle.LoadMessageFileFS(config.I18nFS, fp)
		if err != nil {
			return fmt.Errorf("failed to read i18n file %q: %w", fp, err)
		}
		svc.addMessageFile(mf)
	}

	// Succeeded
	return nil
}
