package svc

import (
	"bytes"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"path"
	"sync"

	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/intf"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/util"
)

type MailNotificationKind string

const (
	MailNotificationKindReply          = MailNotificationKind("reply")
	MailNotificationKindModerator      = MailNotificationKind("moderator")
	MailNotificationKindNewPageComment = MailNotificationKind("newPageComment")
	MailNotificationKindCommentStatus  = MailNotificationKind("commentStatus")
)

// MailService is a service interface for sending mails
type MailService interface {
	// SendCommentNotification sends an email notification about a comment to the given recipient
	SendCommentNotification(kind MailNotificationKind, recipient *data.User, canModerate bool, domain *data.Domain, page *data.DomainPage, comment *data.Comment, commenterName string) error
	// SendConfirmEmail sends an email with a confirmation link. domain is the one the user signed up on as a commenter,
	// nil if they signed up in the Administration UI
	SendConfirmEmail(user *data.User, token *data.Token, domain *data.Domain) error
	// SendEmailUpdateConfirmEmail sends an email for changing the given user's email address
	SendEmailUpdateConfirmEmail(user *data.User, token *data.Token, newEmail string, hmacSignature []byte) error
	// SendPasswordReset sends an email with a password reset link. domain is the one the user requested the reset from,
	// nil if they did so in the Administration UI
	SendPasswordReset(user *data.User, token *data.Token, domain *data.Domain) error
	// SendPluginMail renders the given mail of the plugin with the given ID in the recipient's language, using the
	// app's own email layout, and sends it out
	SendPluginMail(pluginID string, m *intf.Mail) error
	// SendWebhookDisabled notifies the given domain owner that a webhook has been switched off automatically
	SendWebhookDisabled(recipient *data.User, domain *data.Domain, w *data.DomainWebhook) error
}

//----------------------------------------------------------------------------------------------------------------------

// mailBrand is the identity an email is sent under. The zero value stands for that of the instance, which is what mails
// about a user's account use, as opposed to those about a website
type mailBrand struct {
	fromName string // Display name of the sender, empty for the instance's own
	prefix   string // Subject prefix, empty for none
	siteName string // Website name to show in the header. If empty, the Comentario logo is shown instead
	siteHost string // Website host to show below the name, empty if the name is the host
	siteURL  string // URL the header links to
}

// newSiteMailBrand returns a brand for mails about the given domain. The sender is always the domain's host: its name
// is whatever the owner chose, and as a sender it would make it easy to impersonate someone
func newSiteMailBrand(d *data.Domain) *mailBrand {
	b := newSiteHostMailBrand(d)
	b.prefix = d.DisplayName()
	if b.prefix != d.Host {
		b.siteName, b.siteHost = b.prefix, d.Host
	}
	return b
}

// newSiteHostMailBrand returns a brand for mails about the given domain that anyone can have sent to an arbitrary
// address. They only mention the domain's host, never its name, to mitigate the risk of impersonation
func newSiteHostMailBrand(d *data.Domain) *mailBrand {
	return &mailBrand{fromName: d.Host, siteName: d.Host, siteURL: d.RootURL()}
}

//----------------------------------------------------------------------------------------------------------------------

// newMailService instantiates a mailService
func newMailService() *mailService {
	return &mailService{
		templates: make(map[string]*template.Template),
	}
}

// mailService is a blueprint MailService implementation
type mailService struct {
	templates map[string]*template.Template // Template cache
	templMu   sync.RWMutex                  // Template cache mutex
}

func (svc *mailService) SendCommentNotification(kind MailNotificationKind, recipient *data.User, canModerate bool, domain *data.Domain, page *data.DomainPage, comment *data.Comment, commenterName string) error {
	lang := recipient.LangID
	i18n := Services.I18nService()
	t := func(id string, nameValuePairs ...any) string { return i18n.Translate(lang, id, nameValuePairs...) }

	// Figure out the email subject
	var subjectID string
	switch {
	case kind == MailNotificationKindCommentStatus && comment.IsApproved:
		subjectID = "commentApprovedOn"
	case kind == MailNotificationKindCommentStatus:
		subjectID = "commentRejectedOn"
	case kind == MailNotificationKindReply:
		subjectID = "newReplyOn"
	case comment.IsPending:
		subjectID = "commentPendingOn"
	default:
		subjectID = "newCommentOn"
	}
	subject := t(subjectID, "Page", page.DisplayTitle(domain))

	// Figure out email reason
	var reasonID string
	switch {
	case kind == MailNotificationKindReply:
		reasonID = "notificationNewReply"
	case kind == MailNotificationKindNewPageComment:
		reasonID = "notificationNewPageComment"
	case kind == MailNotificationKindCommentStatus:
		reasonID = "notificationCommentStatus"
	case comment.IsPending:
		reasonID = "notificationModPending"
	default:
		reasonID = "notificationModAll"
	}

	// Prepare params
	params := map[string]any{
		"CanModerate":   canModerate,
		"CommenterName": commenterName,
		"CommentURL":    comment.URL(domain.IsHTTPS, domain.Host, page.Path),
		"EmailReason":   t(reasonID, "Site", domain.DisplayNameHost()),
		"HTML":          template.HTML(comment.HTML),
		"IsApproved":    comment.IsApproved,
		"IsPending":     comment.IsPending,
		"Kind":          kind,
		"PageTitle":     page.DisplayTitle(domain),
		"PageURL":       domain.RootURL() + page.Path,
		"UnsubscribeURL": config.ServerConfig.URLForAPI(
			"mail/unsubscribe",
			map[string]string{
				"domain": domain.ID.String(),
				"page":   page.ID.String(),
				"user":   recipient.ID.String(),
				"secret": recipient.SecretToken.String(),
				"kind":   string(kind),
			}),
	}

	// If the user is a moderator
	if canModerate {
		// UI path for the comment properties page
		commentPropPath := fmt.Sprintf("manage/domains/%s/comments/%s", &domain.ID, &comment.ID)

		// Add moderation URLs and a reason only for pending comments
		if comment.IsPending {
			params["ApproveURL"] = i18n.FrontendURL(lang, commentPropPath, map[string]string{"action": "approve"})
			params["RejectURL"] = i18n.FrontendURL(lang, commentPropPath, map[string]string{"action": "reject"})
			params["PendingReason"] = comment.PendingReason
		}

		// Add delete URL
		params["DeleteURL"] = i18n.FrontendURL(lang, commentPropPath, map[string]string{"action": "delete"})
	}

	// Send out a notification email
	err := svc.sendFromTemplate(newSiteMailBrand(domain), lang, "", recipient.Email, subject, "comment-notification.gohtml", params)
	if err != nil {
		logger.Warningf("Failed to send comment notification to %s: %v", recipient, err)
	}
	return err
}

func (svc *mailService) SendConfirmEmail(user *data.User, token *data.Token, domain *data.Domain) error {
	i18n := Services.I18nService()
	t := func(id string, nameValuePairs ...any) string {
		return i18n.Translate(user.LangID, id, nameValuePairs...)
	}

	// A commenter knows the website they signed up on, but not necessarily Comentario
	brand, subject, request, reason, note := &mailBrand{}, t("confirmYourEmail"), t("confirmEmailRequest"), t("confirmEmailExplanation"), ""
	if domain != nil {
		brand = newSiteHostMailBrand(domain)
		subject = t("confirmYourEmailSite", "Host", domain.Host)
		request = t("confirmEmailRequestSite", "Host", domain.Host)
		reason = t("confirmEmailExplanationSite", "Host", domain.Host)
		note = t("accountSharedNote")
	}
	return svc.sendFromTemplate(
		brand,
		user.LangID,
		"",
		user.Email,
		subject,
		"action.gohtml",
		map[string]any{
			"ActionAct":     t("confirmEmailAct"),
			"ActionButton":  t("actionConfirmEmail"),
			"ActionNote":    note,
			"ActionRequest": request,
			"ActionURL":     config.ServerConfig.URLForAPI("auth/confirm", map[string]string{"access_token": token.Value}),
			"EmailReason":   reason + " " + t("ignoreEmail"),
			"UserName":      user.Name,
		})
}

func (svc *mailService) SendEmailUpdateConfirmEmail(user *data.User, token *data.Token, newEmail string, hmacSignature []byte) error {
	i18n := Services.I18nService()
	t := func(id string) string { return i18n.Translate(user.LangID, id) }
	return svc.sendFromTemplate(
		&mailBrand{},
		user.LangID,
		"",
		newEmail,
		t("confirmYourEmailUpdate"),
		"action.gohtml",
		map[string]any{
			"ActionAct":     t("confirmEmailUpdateAct"),
			"ActionButton":  t("actionConfirmEmailUpdate"),
			"ActionRequest": t("confirmEmailUpdateRequest"),
			"ActionURL": config.ServerConfig.URLForAPI(
				"user/email/confirm",
				map[string]string{
					"access_token": token.Value,
					"email":        newEmail,
					"hmac":         hex.EncodeToString(hmacSignature),
				}),
			"EmailReason": t("confirmEmailUpdateExpl") + " " + t("ignoreEmail"),
			"UserName":    user.Name,
		})
}

func (svc *mailService) SendPasswordReset(user *data.User, token *data.Token, domain *data.Domain) error {
	i18n := Services.I18nService()
	t := func(id string, nameValuePairs ...any) string {
		return i18n.Translate(user.LangID, id, nameValuePairs...)
	}

	// As with signing up, a commenter knows the website but not necessarily Comentario
	brand, subject, request, reason, note := &mailBrand{}, t("resetYourPassword"), t("pwdResetRequest"), t("pwdResetExplanation"), ""
	if domain != nil {
		brand = newSiteHostMailBrand(domain)
		subject = t("resetYourPasswordSite", "Host", domain.Host)
		request = t("pwdResetRequestSite", "Host", domain.Host)
		reason = t("pwdResetExplanationSite", "Host", domain.Host)
		note = t("accountSharedNote")
	}
	return svc.sendFromTemplate(
		brand,
		user.LangID,
		"",
		user.Email,
		subject,
		"action.gohtml",
		map[string]any{
			"ActionAct":     t("clickButtonBelow"),
			"ActionButton":  t("actionResetPassword"),
			"ActionNote":    note,
			"ActionRequest": request,
			"ActionURL":     i18n.FrontendURL(user.LangID, "", map[string]string{"passwordResetToken": token.Value}),
			"EmailReason":   reason + " " + t("ignoreEmail"),
			"UserName":      user.Name,
		})
}

func (svc *mailService) SendPluginMail(pluginID string, m *intf.Mail) error {
	// Translate the mail into the data the template renders
	subj, d, err := pluginMailData(pluginID, m)
	if err != nil {
		return err
	}
	err = svc.sendFromTemplate(&mailBrand{}, m.Recipient.LangID, "", m.Recipient.Email, subj, "plugin-message.gohtml", d)

	// Record whether it went out, naming the mail by its subject's ID the way the message repository knows it
	r := m.Recipient
	auditMailSent(m.CorrelationID, AuditMailEvent(pluginMailID(pluginID, m), &r.ID, m.DomainID, r.Name, r.Email), err)
	return err
}

// pluginMailID returns what identifies the given plugin mail in the audit log: its subject's message ID, namespaced
// with the plugin's
func pluginMailID(pluginID string, m *intf.Mail) string {
	var id string
	if m.Subject != nil {
		id = m.Subject.ID
	}
	return pluginID + util.PluginMessageIDSeparator + id
}

// pluginMailData translates the given plugin mail in the recipient's language, returning its subject and the data the
// mail template is to be rendered with
func pluginMailData(pluginID string, m *intf.Mail) (string, map[string]any, error) {
	// A mail with nobody to send it to has no address and no language to be written in, and is a programming error on
	// the plugin's side rather than a mail that failed to go out
	if m == nil || m.Recipient == nil {
		return "", nil, errors.New("mailService.SendPluginMail: mail has no recipient")
	}

	// Every message ID in the mail is the plugin's own, so it's namespaced exactly the way the plugin's messages were
	// when they were merged into the message repository
	lang := m.Recipient.LangID
	i18n := Services.I18nService()
	t := func(msg *intf.Msg) string { return i18n.TranslatePluginMsg(lang, pluginID, msg) }

	// Translate the body. The paragraphs stay plain strings and are escaped by the template: what a plugin provides is
	// text, and no part of the contract lets it contribute markup
	pp := make([]string, 0, len(m.Paragraphs))
	for _, p := range m.Paragraphs {
		pp = append(pp, t(p))
	}

	// Translate the optional call to action
	var actLabel, actURL string
	if m.Action != nil {
		actLabel, actURL = t(m.Action.Label), m.Action.URL
	}

	subject := t(m.Subject)
	return subject,
		map[string]any{
			"ActionButton": actLabel,
			"ActionURL":    actURL,
			"EmailReason":  t(m.Reason),
			"Paragraphs":   pp,
			"UserName":     m.Recipient.Name,
		},
		nil
}

func (svc *mailService) SendWebhookDisabled(recipient *data.User, domain *data.Domain, w *data.DomainWebhook) error {
	i18n := Services.I18nService()
	t := func(id string, nameValuePairs ...any) string {
		return i18n.Translate(recipient.LangID, id, nameValuePairs...)
	}
	err := svc.sendFromTemplate(
		&mailBrand{},
		recipient.LangID,
		"",
		recipient.Email,
		t("webhookDisabled"),
		"action.gohtml",
		map[string]any{
			"ActionAct":     t("webhookDisabledAct"),
			"ActionButton":  t("actionOpenDomain"),
			"ActionRequest": t("webhookDisabledReason", "Webhook", w.DisplayName(), "Host", domain.Host, "Reason", w.DisabledReason),
			"ActionURL":     i18n.FrontendURL(recipient.LangID, fmt.Sprintf("manage/domains/%s", &domain.ID), nil),
			"EmailReason":   t("webhookDisabledExplanation"),
			"UserName":      recipient.Name,
		})
	if err != nil {
		logger.Warningf("Failed to send webhook disabled notification to %s: %v", recipient, err)
	}
	return err
}

// auditMailSent records whether a mail the server sent on its own -- one no request is waiting on, so that nobody
// would learn of it failing otherwise -- went out, as an entry of the given event. The entry is detached, as a mail
// only ever follows a change already committed, and shares the given correlation ID, or gets one of its own if that is
// nil. A failure to record it is logged, the mail being gone either way
func auditMailSent(crid *uuid.UUID, e *AuditEvent, sendErr error) {
	ac := NewSystemAuditContext()
	if crid != nil {
		ac.CorrelationID = *crid
	}
	outcome := intf.AuditOutcomeSuccess
	if sendErr != nil {
		outcome = intf.AuditOutcomeFailed
	}
	if err := Services.AuditService(nil).RecordDetached(ac, e, outcome); err != nil {
		logger.Errorf("auditMailSent(%q): entry lost: %v", e.Details["mail"], err)
	}
}

// getTemplate returns a cached template by its language and name, or nil if there's none
func (svc *mailService) getTemplate(lang, name string) *template.Template {
	svc.templMu.RLock()
	defer svc.templMu.RUnlock()
	return svc.templates[lang+"/"+name]
}

// execTemplateFile loads and executes a named template from the corresponding file, as well as the base template.
// Returns the resulting string
func (svc *mailService) execTemplateFile(lang, name string, data map[string]any) (string, error) {
	// Identify a language best matching the requested one
	i18n := Services.I18nService()
	langID := i18n.BestLangFor(lang)

	// If the template hasn't been loaded yet, load and parse it
	templ := svc.getTemplate(langID, name)
	if templ == nil {
		// Create a new template
		templ = template.New(name).
			// Add required functions
			Funcs(template.FuncMap{
				// Message parameters are given as alternating name/value pairs, since a template has no way to write
				// a map literal: {{ T "helloName" "Name" .UserName }}
				"T": func(id string, nameValuePairs ...any) string { return i18n.Translate(langID, id, nameValuePairs...) },
			})

		// Parse the base and the "flesh" template files
		if err := svc.parseTemplateFiles(templ, "_base.gohtml", name); err != nil {
			return "", fmt.Errorf("parsing HTML template files failed: %w", err)
		}

		// Cache the parsed template. We need to "namespace" them by language because the "T" (Translate) function,
		// which takes language as an argument, has been bound during template compilation above
		svc.templMu.Lock()
		svc.templates[langID+"/"+name] = templ
		svc.templMu.Unlock()
		logger.Debugf("Parsed HTML template %q", name)
	}

	// Execute the template
	var buf bytes.Buffer
	if err := templ.Execute(&buf, data); err != nil {
		return "", fmt.Errorf("executing template %q failed: %w", name, err)
	}

	// Succeeded
	return buf.String(), nil
}

// parseTemplateFiles reads and parses the specified template file from the template dir
func (svc *mailService) parseTemplateFiles(t *template.Template, names ...string) error {
	// Read the files
	for _, name := range names {
		d, err := config.TemplatesFS.ReadFile(path.Join(config.EmbedTemplatePath, name))
		if err == nil {
			_, err = t.Parse(string(d))
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// send an email
func (svc *mailService) send(fromName, replyTo, recipient, subject, htmlMessage string, embedFiles map[string][]byte) error {
	logger.Debugf("mailService.send(%q, %q, %q, %q, [%d files])", fromName, replyTo, recipient, subject, len(embedFiles))

	// Send a new mail
	if err := util.TheMailer.Mail(fromName, replyTo, recipient, subject, htmlMessage, embedFiles); err != nil {
		return fmt.Errorf("failed to send email to %q: %w", recipient, err)
	}

	logger.Debugf("Successfully sent an email to %q", recipient)
	return nil
}

// sendFromTemplate sends an email from the provided template under the given brand
func (svc *mailService) sendFromTemplate(brand *mailBrand, lang, replyTo, recipient, subject, templateFile string, templateData map[string]any) error {
	logger.Debugf("mailService.sendFromTemplate(%q, %q, %q, %q, ...)", replyTo, recipient, subject, templateFile)

	// Prepend the subject with the brand's prefix, if any
	if brand.prefix != "" {
		subject = brand.prefix + ": " + subject
	}

	// Add the data the base template needs
	templateData["Lang"] = lang
	templateData["Title"] = subject
	templateData["SiteName"] = brand.siteName
	templateData["SiteHost"] = brand.siteHost
	templateData["SiteURL"] = brand.siteURL

	// Load and execute the template
	body, err := svc.execTemplateFile(lang, templateFile, templateData)
	if err != nil {
		return fmt.Errorf("failed to execute HTML template file %q: %v", templateFile, err)
	}

	// Load the logo, unless the header shows the website instead
	var files map[string][]byte
	if brand.siteName == "" {
		logoFN := path.Join(config.EmbedTemplatePath, "images", "logo.png")
		logo, err := config.TemplatesFS.ReadFile(logoFN)
		if err != nil {
			return fmt.Errorf("failed to load logo from file %q: %w", logoFN, err)
		}
		files = map[string][]byte{logoFN: logo}
	}

	// Send the mail
	return svc.send(brand.fromName, replyTo, recipient, subject, body, files)
}
