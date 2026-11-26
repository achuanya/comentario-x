package handlers

import (
	"maps"
	"path"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
	"golang.org/x/text/language/display"
)

func ConfigDynamicReset(params api_general.ConfigDynamicResetParams, user *data.User) middleware.Responder {
	// Verify the user is a superuser
	if errm := Verifier.UserIsSuperuser(user); errm != nil {
		return errm
	}

	// Reset the config
	if err := svc.Services.DynConfigService().Reset(); err != nil {
		return newError(err)
	}

	// Record the action. The config isn't stored transactionally, so this comes after it's been saved
	auditDetached(
		user,
		params.HTTPRequest,
		&svc.AuditEvent{Action: "config.dynamic.reset", ObjectType: intf.AuditObjectConfig},
		intf.AuditOutcomeSuccess)

	// Succeeded
	return api_general.NewConfigDynamicResetNoContent()
}

func ConfigDynamicUpdate(params api_general.ConfigDynamicUpdateParams, user *data.User) middleware.Responder {
	// Verify the user is a superuser
	if errm := Verifier.UserIsSuperuser(user); errm != nil {
		return errm
	}

	// Keep the values as they are now, to record what has changed
	oldConfig, err := svc.Services.DynConfigService().GetAll()
	if err != nil {
		return newError(err)
	}

	// Verify the Administration UI CAPTCHA provider, if it's being set, is usable
	vals := data.DynConfigDTOsToMap(params.Body)
	if id, ok := vals[data.ConfigKeyAuthCaptchaProvider]; ok {
		if err := svc.Services.CaptchaService().ValidateInstanceProvider(id); err != nil {
			return exmodels.ErrorInvalidPropertyValue.WithDetails(err.Error())
		}
	}

	// Update the config
	if err := svc.Services.DynConfigService().Update(&user.ID, vals); err != nil {
		return newError(err)
	}

	// Record what has changed, if anything. The config isn't stored transactionally, so this comes after it's been saved
	changes := data.AuditChanges{}
	for _, k := range slices.Sorted(maps.Keys(vals)) {
		old := ""
		if item, ok := oldConfig[k]; ok {
			old = item.Value
		}
		changes = changes.Add(string(k), old, vals[k])
	}
	if len(changes) > 0 {
		auditDetached(
			user,
			params.HTTPRequest,
			&svc.AuditEvent{Action: "config.dynamic.update", ObjectType: intf.AuditObjectConfig, Details: changes.Details()},
			intf.AuditOutcomeSuccess)
	}

	// Succeeded
	return api_general.NewConfigDynamicUpdateNoContent()
}

//goland:noinspection GoUnusedParameter
func ConfigExtensionsGet(api_general.ConfigExtensionsGetParams, *data.User) middleware.Responder {
	// Succeeded: return the extensions available on this instance, sorted by ID
	return api_general.NewConfigExtensionsGetOK().WithPayload(&api_general.ConfigExtensionsGetOKBody{
		Extensions: data.SliceToDTOs[*data.DomainExtension, *models.DomainExtension](svc.Services.DomainExtensionRegistry().List()),
	})
}

//goland:noinspection GoUnusedParameter
func ConfigWebhookEventsGet(api_general.ConfigWebhookEventsGetParams, *data.User) middleware.Responder {
	// Serve the event type registry
	return api_general.NewConfigWebhookEventsGetOK().WithPayload(&api_general.ConfigWebhookEventsGetOKBody{
		EventTypes: data.SliceToDTOs[*data.WebhookEventTypeMeta, *models.WebhookEventTypeMeta](data.SubscribableWebhookEventTypes()),
	})
}

func ConfigGet(params api_general.ConfigGetParams) middleware.Responder {
	// Prepare a slice of IdP IDs
	var idps []*exmodels.FederatedIdentityProvider
	for fid, fidp := range config.FederatedIdProviders {
		// If the provider is configured, add it to the slice
		if _, ok, _, _ := config.GetFederatedIdP(fid); ok {
			idps = append(idps, fidp.ToDTO())
		}
	}

	// Sort the providers by ID for a stable ordering
	sort.Slice(idps, func(i, j int) bool {
		return idps[i].ID < idps[j].ID
	})

	// Prepare a languages slice
	var langs []*models.UILanguage
	i18n := svc.Services.I18nService()
	for _, t := range i18n.LangTags() {
		langs = append(langs, &models.UILanguage{
			ID:                 t.String(),
			NameEnglish:        display.English.Languages().Name(t),
			NameNative:         display.Self.Name(t),
			IsFrontendLanguage: i18n.IsFrontendTag(t),
		})
	}

	// Fetch dynamic config
	dynConfig, err := svc.Services.DynConfigService().GetAll()
	if err != nil {
		return newError(err)
	}

	// Find out which actions in the Administration UI require a CAPTCHA
	captcha, err := svc.Services.CaptchaService().Info(nil)
	if err != nil {
		return newError(err)
	}

	// Convert plugin config into DTOs
	var pluginCfgs []*models.PluginConfig
	var logo *models.PluginUILogo
	lang := i18n.GuessFrontendUserLanguage(params.HTTPRequest)
	for id, cfg := range svc.Services.PluginManager().PluginConfigs() {
		pluginCfgs = append(pluginCfgs, pluginConfigToDTO(id, cfg, lang))
		// At most one plugin replaces the logo, which the plugin manager makes sure of
		if l := pluginLogoToDTO(id, cfg, lang); l != nil {
			logo = l
		}
	}

	// Succeeded
	return api_general.NewConfigGetOK().
		WithPayload(&models.InstanceConfig{
			DynamicConfig: dynConfig.ToDTO(),
			PluginConfig:  &models.InstancePluginConfig{Plugins: pluginCfgs, Logo: logo},
			StaticConfig: &models.InstanceStaticConfig{
				BaseDocsURL:           config.ServerConfig.BaseDocsURL,
				BaseURL:               config.ServerConfig.ParsedBaseURL().String(),
				DefaultLangID:         util.DefaultLanguage.String(),
				FederatedIdps:         idps,
				HomeContentURL:        strfmt.URI(config.ServerConfig.HomeContentURL),
				InstanceColour:        config.ServerConfig.Instance.Colour,
				InstanceLabel:         config.ServerConfig.Instance.Label,
				InstanceTitlePrefix:   config.ServerConfig.Instance.EffectiveTitlePrefix(),
				LiveUpdateEnabled:     svc.Services.WebSocketsService().Active(),
				MaxImportFileSize:     uint64(config.ServerConfig.MaxImportFileSize),
				PageViewStatsEnabled:  !config.ServerConfig.Stats.DisablePageViews,
				PageViewStatsMaxDays:  config.ServerConfig.Stats.MaxDays,
				PrivacyPolicyURL:      config.ServerConfig.PrivacyPolicyURL,
				ResultPageSize:        util.ResultPageSize,
				ServerTime:            strfmt.DateTime(time.Now().UTC()),
				TermsOfServiceURL:     config.ServerConfig.TermsOfServiceURL,
				UILanguages:           langs,
				WebhooksAllowInsecure: config.ServerConfig.Webhooks.AllowInsecure,
				WebhooksEnabled:       !config.ServerConfig.Webhooks.Disable,
				WebhooksMaxPerDomain:  uint64(config.ServerConfig.Webhooks.MaxPerDomain),
				Captcha:               captcha,
			},
		})
}

func ConfigVersionsGet(_ api_general.ConfigVersionsGetParams, user *data.User) middleware.Responder {
	// Verify the user is a superuser or owns at least one domain
	if !user.IsSuperuser {
		if cnt, err := svc.Services.DomainService(nil).CountForUser(&user.ID, true, false); err != nil {
			return newError(err)
		} else if cnt == 0 {
			return exmodels.ErrorNotDomainOwner
		}
	}

	// A domain owner only gets the server version
	ver := svc.Services.VersionService()
	res := &models.InstanceVersions{
		BuildDate: strfmt.DateTime(ver.BuildDate()),
		Current:   ver.CurrentVersion(),
	}

	// Anything else is only disclosed to a superuser
	if user.IsSuperuser {
		if d := ver.LatestRelease(); d != nil {
			res.LatestRelease = &models.ReleaseMetadata{
				Name:    d.Name(),
				PageURL: d.PageURL(),
				Version: d.Version(),
			}
		}

		// Collect plugin versions
		res.Plugins = []*models.PluginVersion{}
		for id, cfg := range svc.Services.PluginManager().PluginConfigs() {
			res.Plugins = append(res.Plugins, &models.PluginVersion{ID: id, Version: cfg.Version})
		}
		slices.SortFunc(res.Plugins, func(a, b *models.PluginVersion) int { return strings.Compare(a.ID, b.ID) })

		res.DbVersion = ver.DBVersion()
		res.IsUpgradable = new(ver.IsUpgradable())
	}

	// Succeeded
	return api_general.NewConfigVersionsGetOK().WithPayload(res)
}

// pluginConfigToDTO converts the given plugin config into a DTO model, in the given user interface language: all
// language-specific parts get resolved here, so that the frontend only ever deals with the language it asked for
func pluginConfigToDTO(id string, cfg *plugin.Config, lang string) *models.PluginConfig {
	// Convert plugs to DTOs, translating each plug's optional label
	i18n := svc.Services.I18nService()
	var plugs []*models.PluginUIPlugConfig
	for _, p := range cfg.UIPlugs {
		var icon *models.PluginUIIcon
		if p.Icon != nil {
			icon = &models.PluginUIIcon{Width: int64(p.Icon.Width), Height: int64(p.Icon.Height), Path: p.Icon.Path}
		}
		plugs = append(plugs, &models.PluginUIPlugConfig{
			ComponentTag: p.ComponentTag,
			Icon:         icon,
			Label:        i18n.TranslatePluginMsg(lang, id, p.Label),
			Location:     string(p.Location),
			Path:         p.Path,
		})
	}

	// Convert resources to DTOs, keeping only those of the language the plugin is to be served in
	resLang := pluginResourceLang(cfg, lang)
	var resources []*models.PluginUIResourceConfig
	for _, r := range cfg.UIResources {
		// A language-neutral resource is served in every language
		if r.Language != "" && r.Language != resLang {
			continue
		}
		resources = append(resources, &models.PluginUIResourceConfig{
			Rel:  r.Rel,
			Type: r.Type,
			URL:  r.URL,
		})
	}

	return &models.PluginConfig{
		ID:          id,
		Path:        cfg.Path,
		UIPlugs:     plugs,
		UIResources: resources,
	}
}

// pluginLogoToDTO converts the logo replacement of the given plugin, if any, into a DTO model, in the given user
// interface language. The URLs are made relative to the base URL, so that the frontend treats them as it does the URLs
// of the plugin's UI resources. Returns nil if the plugin doesn't replace the logo
func pluginLogoToDTO(id string, cfg *plugin.Config, lang string) *models.PluginUILogo {
	l := cfg.UILogo
	if l == nil {
		return nil
	}
	res := &models.PluginUILogo{
		URL: path.Join(cfg.Path, l.URL),
		Alt: svc.Services.I18nService().TranslatePluginMsg(lang, id, l.Alt),
	}
	if l.IconURL != "" {
		res.IconURL = path.Join(cfg.Path, l.IconURL)
	}
	return res
}

// pluginResourceLang returns the language the given plugin's UI resources are to be served in for a user with the
// given language: the requested one when the plugin has resources in it, otherwise the default UI language, which is
// what a plugin that localises its UI at all is expected to provide
func pluginResourceLang(cfg *plugin.Config, lang string) string {
	for _, r := range cfg.UIResources {
		if r.Language == lang {
			return lang
		}
	}
	return util.DefaultLanguage.String()
}
