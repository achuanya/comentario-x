package handlers

import (
	"cmp"
	"errors"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/extend/plugin"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_embed"
	"gitlab.com/comentario/comentario/internal/config"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func EmbedCommentCount(params api_embed.EmbedCommentCountParams) middleware.Responder {
	// Fetch the domain either by domain ID or host. The endpoint is anonymous, so there's no user to look up
	domain, _, errm := embedDomainGet(data.OptionalUUIDOf(params.Body.DomainID), string(params.Body.Host), nil)
	if errm != nil {
		return errm
	}

	// Validate the request origin against the domain's allowed origins
	if errm := Verifier.DomainOrigin(domain, params.HTTPRequest); errm != nil {
		return errm
	}

	// Fetch comment counts
	cc, err := svc.Services.PageService(nil).CommentCounts(&domain.ID, util.ToStringSlice(params.Body.Paths))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_embed.NewEmbedCommentCountOK().WithPayload(&api_embed.EmbedCommentCountOKBody{CommentCounts: cc})
}

func EmbedCommentDelete(params api_embed.EmbedCommentDeleteParams, user *data.User) middleware.Responder {
	// Delete the comment
	if errm := commentDelete(data.UUIDOf(params.UUID), user, params.HTTPRequest); errm != nil {
		return errm
	}

	// Succeeded
	return api_embed.NewEmbedCommentDeleteNoContent()
}

// embedCommentVisible returns whether the given comment may be seen by the given user in the embedded comment list. It
// mirrors the per-comment filtering EmbedCommentList applies via ListWithCommenters, namely a comment is invisible when:
//   - it's rejected
//   - it's deleted and deleted comments are configured to be hidden
//   - it's pending and the user is neither a moderator nor its author
func embedCommentVisible(comment *data.Comment, user *data.User, moderator, showDeleted bool) bool {
	switch {
	// Rejected
	case !comment.IsPending && !comment.IsApproved:
		return false

	// Deleted while deleted comments are hidden
	case comment.IsDeleted && !showDeleted:
		return false

	// Pending: only the moderator and the author may see it. NB: an anonymous user never counts as the author, as that
	// would expose every other anonymous user's pending comments
	case comment.IsPending && !moderator:
		return !user.IsAnonymous() && comment.UserCreated.Valid && comment.UserCreated.UUID == user.ID
	}
	return true
}

func EmbedCommentGet(params api_embed.EmbedCommentGetParams) middleware.Responder {
	// Try to authenticate the user
	user, _, err := svc.Services.AuthService(nil).GetUserSessionBySessionHeader(params.HTTPRequest)
	if err != nil {
		// Failed, consider the user anonymous
		user = data.AnonymousUser
	}

	// Find the comment and related objects
	comment, page, domain, domainUser, errm := commentGetCommentPageDomainUser(data.UUIDOf(params.UUID), &user.ID)
	if errm != nil {
		return errm
	}

	// To be consistent with the way the comment list works, return a "404 Not Found" when the comment isn't visible to
	// the user
	moderator := user.IsSuperuser || domainUser.CanModerate()
	showDeleted := svc.Services.DomainConfigService(nil).GetBool(&domain.ID, data.DomainConfigKeyShowDeletedComments)
	if !embedCommentVisible(comment, user, moderator, showDeleted) {
		return exmodels.ErrorNotFound
	}

	// Also hide the comment when any of its ancestors is invisible: the comment list drops such orphans (recursively),
	// so returning them here would let the client render a comment that a page reload would make disappear
	cs := svc.Services.CommentService(nil)
	for cur := comment; cur.ParentID.Valid; {
		parent, err := cs.FindByID(&cur.ParentID.UUID)
		if err != nil {
			// A missing parent means a broken tree, which makes the comment an orphan just the same
			return newError(err)
		} else if !embedCommentVisible(parent, user, moderator, showDeleted) {
			return exmodels.ErrorNotFound
		}
		cur = parent
	}

	// Find the comment author, if any
	var cr *models.Commenter
	if comment.UserCreated.Valid {
		// Anonymous commenter
		if comment.UserCreated.UUID == data.AnonymousUser.ID {
			cr = data.AnonymousUser.ToCommenter(true, false)

			// Non-anonymous, existing user: fetch it
		} else if u, du, err := svc.Services.UserService(nil).FindDomainUserByID(&comment.UserCreated.UUID, &domain.ID); err != nil {
			return newError(err)

		} else {
			// Convert to Commenter
			cr = u.
				CloneWithClearance(user.IsSuperuser, domainUser.IsAnOwner(), domainUser.IsAModerator()).
				ToCommenter(du.IsACommenter(), du.IsAModerator())
		}
	}

	// Succeeded
	return api_embed.NewEmbedCommentGetOK().WithPayload(&api_embed.EmbedCommentGetOKBody{
		Comment:   comment.CloneWithClearance(user, domainUser).ToDTO(domain.IsHTTPS, domain.Host, page.Path),
		Commenter: cr,
	})
}

func EmbedCommentList(params api_embed.EmbedCommentListParams) middleware.Responder {
	// Try to authenticate the user
	user, _, err := svc.Services.AuthService(nil).GetUserSessionBySessionHeader(params.HTTPRequest)
	if err != nil {
		// Failed, consider the user anonymous
		user = data.AnonymousUser
	}

	// Fetch the domain and its user either by domain ID or host
	domain, domainUser, errm := embedDomainGet(data.OptionalUUIDOf(params.Body.DomainID), string(params.Body.Host), &user.ID)
	if errm != nil {
		return errm
	}

	// Validate the request origin against the domain's allowed origins
	if errm := Verifier.DomainOrigin(domain, params.HTTPRequest); errm != nil {
		return errm
	}

	// Fetch the page. The view is registered only once the comments have been served, below: a request a plugin refuses
	// serves nothing, and isn't a view
	page, pageAdded, err := svc.Services.PageService(nil).UpsertByDomainPath(domain, data.PathToString(params.Body.Path), "")
	if err != nil {
		return newError(err)
	}

	// Fetch user's settings, unless it's a new page; use the default settings otherwise
	dpu := data.DefaultDomainPageUser(&page.ID, &user.ID)
	if !pageAdded {
		if dpu, err = svc.Services.PageService(nil).GetUserSettings(&page.ID, &user.ID); err != nil {
			return newError(err)
		}
	}

	// Obtain domain config
	dc, err := svc.Services.DomainConfigService(nil).GetAll(&domain.ID)
	if err != nil {
		return newError(err)
	}

	// Prepare page info
	pageInfo := &exmodels.PageInfo{
		AuthAnonymous:               domain.AuthAnonymous,
		AuthLocal:                   domain.AuthLocal,
		AuthSso:                     domain.AuthSSO,
		AuthUnregisteredRequireName: dc.GetBool(data.DomainConfigKeyUnregisteredRequireName),
		BaseDocsURL:                 config.ServerConfig.BaseDocsURL,
		CommentCustomNameModerator:  dc.GetBool(data.DomainConfigKeyCommentCustomNameModerator),
		CommentDeletionAuthor:       dc.GetBool(data.DomainConfigKeyCommentDeletionAuthor),
		CommentDeletionModerator:    dc.GetBool(data.DomainConfigKeyCommentDeletionModerator),
		CommentEditingAuthor:        dc.GetBool(data.DomainConfigKeyCommentEditingAuthor),
		CommentEditingModerator:     dc.GetBool(data.DomainConfigKeyCommentEditingModerator),
		DefaultLangID:               util.DefaultLanguage.String(),
		DefaultSort:                 domain.DefaultSort,
		DomainID:                    domain.ID,
		DomainName:                  domain.DisplayName(),
		EnableCommentVoting:         dc.GetBool(data.DomainConfigKeyEnableCommentVoting),
		EnableRss:                   dc.GetBool(data.DomainConfigKeyRSSEnabled),
		FederatedSignupEnabled:      dc.GetBool(data.DomainConfigKeyFederatedSignupEnabled),
		IsDomainReadonly:            domain.IsReadonly,
		IsPageReadonly:              page.IsReadonly,
		LiveUpdateEnabled:           svc.Services.WebSocketsService().Active(),
		LocalSignupEnabled:          dc.GetBool(data.DomainConfigKeyLocalSignupEnabled),
		MarkdownImagesEnabled:       dc.GetBool(data.DomainConfigKeyMarkdownImagesEnabled),
		MarkdownLinksEnabled:        dc.GetBool(data.DomainConfigKeyMarkdownLinksEnabled),
		MarkdownSpoilersEnabled:     dc.GetBool(data.DomainConfigKeyMarkdownSpoilersEnabled),
		MarkdownTablesEnabled:       dc.GetBool(data.DomainConfigKeyMarkdownTablesEnabled),
		MaxCommentLength:            dc.GetInt(data.DomainConfigKeyMaxCommentLength),
		NotifyNewComments:           dpu.NotifyNewComments,
		PageID:                      page.ID,
		PrivacyPolicyURL:            embedLegalURL(dc, data.DomainConfigKeyLegalPrivacyPolicyURL, config.ServerConfig.PrivacyPolicyURL),
		ShowDeletedComments:         dc.GetBool(data.DomainConfigKeyShowDeletedComments),
		ShowLoginForUnauth:          dc.GetBool(data.DomainConfigKeyShowLoginForUnauth),
		SsoNonInteractive:           domain.SSONonInteractive,
		SsoSignupEnabled:            dc.GetBool(data.DomainConfigKeySsoSignupEnabled),
		SsoURL:                      domain.SSOURL,
		TermsOfServiceURL:           embedLegalURL(dc, data.DomainConfigKeyLegalTosURL, config.ServerConfig.TermsOfServiceURL),
	}

	// Tell the client which actions require solving a CAPTCHA, if any
	if pageInfo.Captcha, err = svc.Services.CaptchaService().Info(domain); err != nil {
		return newError(err)
	}

	// Fetch the domain's identity providers
	if idpIDs, err := svc.Services.DomainService(nil).ListDomainFederatedIdPs(&domain.ID); err != nil {
		return newError(err)
	} else {
		// Make a list of identity providers whose IDs are on the list
		for _, idpID := range idpIDs {
			if _, ok, _, fidp := config.GetFederatedIdP(idpID); ok {
				pageInfo.Idps = append(pageInfo.Idps, fidp.ToDTO())
			}
		}
	}

	// Add a notification relevant for the visitor, if necessary
	switch {
	case pageInfo.IsDomainReadonly || pageInfo.IsPageReadonly:
		pageInfo.AddNotification(exmodels.NotificationSeverityInfo, "pageIsReadonly", "")

	case !pageInfo.AuthAnonymous && !pageInfo.AuthLocal && !pageInfo.AuthSso && len(pageInfo.Idps) == 0:
		pageInfo.AddNotification(exmodels.NotificationSeverityWarning, "domainAuthUnconfigured", "")
	}

	// Fire a "before" event if the plugin manager is active
	pMgr := svc.Services.PluginManager()
	if pMgr.Active() {
		e := &plugin.DomainBeforeEmbedCommentListEvent{}
		if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
			e.SetDomain(domain.ToPluginDomain())
			e.SetDomainPage(page.ToPluginDomainPage())

			// Handle the event
			return pMgr.HandleEvent(e, tx)
		}); err != nil {
			return newError(err)
		}

		// Add any notifications the plugin produced (their message IDs are already namespaced with the plugin ID)
		for _, n := range e.Notifications() {
			pageInfo.AddPluginNotification(n.Severity, n.ID, n.Details)
		}
	}

	// Fetch comments and commenters
	comments, commenterMap, err := svc.Services.CommentService(nil).ListWithCommenters(
		user,
		domainUser,
		&domain.ID,
		&page.ID,
		nil,
		nil,
		true,
		true,
		false, // Don't include rejected: no one's interested in spam
		svc.Services.DomainConfigService(nil).GetBool(&domain.ID, data.DomainConfigKeyShowDeletedComments),
		true, // Filter out orphans (they won't show up on the client anyway)
		"",
		"",
		data.SortAsc,
		-1)
	if err != nil {
		return newError(err)
	}

	// Register the view in page statistics, and in domain statistics in the background, ignoring any error there.
	// Skipped when page view gathering is disabled
	if err := svc.Services.PageService(nil).RegisterView(&page.ID, params.HTTPRequest); err != nil {
		return newError(err)
	}
	if !config.ServerConfig.Stats.DisablePageViews {
		svc.Services.Go(func() { _ = svc.Services.DomainService(nil).IncrementCounts(&domain.ID, 0, 1) })
	}

	// Succeeded
	return api_embed.NewEmbedCommentListOK().WithPayload(&api_embed.EmbedCommentListOKBody{
		Commenters: slices.Collect(maps.Values(commenterMap)),
		Comments:   comments,
		PageInfo:   pageInfo,
	})
}

func EmbedCommentModerate(params api_embed.EmbedCommentModerateParams, user *data.User) middleware.Responder {
	// Update the comment
	if errm := commentModerate(data.UUIDOf(params.UUID), user, params.HTTPRequest, false, conv.Value(params.Body.Approve)); errm != nil {
		return errm
	}

	// Succeeded
	return api_embed.NewEmbedCommentModerateNoContent()
}

func EmbedCommentNew(params api_embed.EmbedCommentNewParams) middleware.Responder {
	// Extract domain ID
	domainID := data.UUIDOf(params.Body.DomainID)

	// If the comment isn't submitted as a unregistered, authenticate the user
	user := data.AnonymousUser
	if !params.Body.Unregistered {
		if u, _, err := svc.Services.AuthService(nil).GetUserSessionBySessionHeader(params.HTTPRequest); err != nil {
			return exmodels.ErrorUnauthenticated
		} else {
			// Successfully authenticated
			user = u
		}
	}

	// Fetch the domain and the user, creating one if necessary
	domain, domainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(domainID, &user.ID, true)
	if errors.Is(err, svc.ErrNotFound) {
		// No domain found for this host
		return exmodels.ErrorUnknownHost
	} else if err != nil {
		return newError(err)
	}

	// If the domain disallows anonymous commenting, verify the user is authenticated
	if !domain.AuthAnonymous {
		if errm := Verifier.UserIsAuthenticated(user); errm != nil {
			return errm
		}
	}

	// Fetch the page: it must exist at this point, under the assumption that one has to list existing comments prior to
	// adding a new one
	page, err := svc.Services.PageService(nil).FindByDomainPath(&domain.ID, data.PathToString(params.Body.Path))
	if err != nil {
		return newError(err)
	}

	// Parse the parent ID
	var parentID uuid.NullUUID
	if pid := data.OptionalUUIDOf(params.Body.ParentID); pid != nil {
		parentID = uuid.NullUUID{UUID: *pid, Valid: true}
	}

	// Verify the domain, the page, and the user aren't readonly
	switch {
	case domain.IsReadonly:
		return exmodels.ErrorDomainReadonly
	case page.IsReadonly:
		return exmodels.ErrorPageReadonly
	case domainUser.IsReadonly():
		return exmodels.ErrorUserReadonly
	}

	// Prepare a comment
	comment := &data.Comment{
		ID:          uuid.New(),
		ParentID:    parentID,
		PageID:      page.ID,
		CreatedTime: time.Now().UTC(),
		UserCreated: uuid.NullUUID{UUID: user.ID, Valid: true},
	}

	// Determine the author's name. Unregistered users may send whatever name they like
	dcs := svc.Services.DomainConfigService(nil)
	if params.Body.Unregistered {
		comment.AuthorName = strings.TrimSpace(params.Body.AuthorName)

		// If the domain requires a name for unregistered commenters, verify one has been provided
		if comment.AuthorName == "" && dcs.GetBool(&domain.ID, data.DomainConfigKeyUnregisteredRequireName) {
			return exmodels.ErrorMissingPropertyValue.WithDetails("authorName")
		}

		// Moderators+ can have a custom name if it's allowed in domain config
	} else if domainUser.CustomName != "" && (user.IsSuperuser || domainUser.CanModerate()) && dcs.GetBool(&domain.ID, data.DomainConfigKeyCommentCustomNameModerator) {
		comment.AuthorName = domainUser.CustomName
	}

	// A comment by an unregistered user may require solving a CAPTCHA. The check comes after the validations above, so
	// that a request that would get refused anyway doesn't spend a solution, and before anything costly or lasting. If
	// the provider is unavailable, the comment is accepted, but held for moderation: an outage shouldn't silence a site
	captchaUnverified := false
	if user.IsAnonymous() {
		var errm *exmodels.Error
		check := CaptchaCheck{
			Domain:        domain,
			Action:        svc.CaptchaActionUnregisteredComment,
			IfUnavailable: CaptchaFailOpen,
			Audit:         captchaAuditDomain(domain),
		}
		if captchaUnverified, errm = Verifier.CaptchaPassed(params.HTTPRequest, &check); errm != nil {
			return errm
		}
	}

	// Process the markdown into HTML
	if err := svc.Services.CommentService(nil).SetMarkdown(comment, params.Body.Markdown, &domain.ID, nil); err != nil {
		return newError(err)
	}

	// Store IP and location
	comment.AuthorIP, comment.AuthorCountry = util.UserIPCountry(params.HTTPRequest, !config.ServerConfig.Logging.FullIPs)

	// Determine comment state
	if captchaUnverified {
		comment.WithModerated(nil, true, false, "CAPTCHA could not be verified")
	} else if b, reason, err := svc.Services.PerlustrationService().NeedsModeration(params.HTTPRequest, comment, domain, page, user, domainUser, false); err != nil {
		return newError(err)
	} else if b {
		// Comment needs to be approved
		comment.WithModerated(nil, true, false, reason)
	} else {
		// No need for moderator approval
		comment.WithModerated(&user.ID, false, true, "")
	}

	// Persist a new comment record. No transaction required as it's an atomic operation
	if err := svc.Services.CommentService(nil).Create(comment); err != nil {
		return newError(err)
	}

	// Update page/domain comment counts: a comment pending moderation isn't counted until it gets approved
	commentCountsUpdate(domain, page, false, comment.IsCounted())

	// Notify users via email about this new comment
	svc.Services.Go(func() { sendNewCommentNotifications(domain, page, comment, user) })

	// Notify websocket subscribers
	commentWebSocketNotify(page, comment, "new")

	// Notify webhook subscribers
	svc.Services.WebhookService(nil).EmitCommentCreated(domain, page, comment, user, domainUser)

	// Succeeded
	return api_embed.NewEmbedCommentNewOK().WithPayload(&api_embed.EmbedCommentNewOKBody{
		Comment: comment.ToDTO(domain.IsHTTPS, domain.Host, page.Path),
		Commenter: user.
			CloneWithClearance(user.IsSuperuser, domainUser.IsOwner, domainUser.IsModerator).
			ToCommenter(domainUser.IsCommenter, domainUser.IsModerator),
	})
}

func EmbedCommentPreview(params api_embed.EmbedCommentPreviewParams) middleware.Responder {
	// Extract domain ID
	domainID := data.UUIDOf(params.Body.DomainID)

	// Render the passed markdown
	c := &data.Comment{}
	if err := svc.Services.CommentService(nil).SetMarkdown(c, params.Body.Markdown, domainID, nil); err != nil {
		return newError(err)
	}

	// Succeeded
	return api_embed.NewEmbedCommentPreviewOK().WithPayload(&api_embed.EmbedCommentPreviewOKBody{HTML: c.HTML})
}

func EmbedCommentSticky(params api_embed.EmbedCommentStickyParams, user *data.User) middleware.Responder {
	// Find the comment and related objects
	comment, page, domain, domainUser, errm := commentGetCommentPageDomainUser(data.UUIDOf(params.UUID), &user.ID)
	if errm != nil {
		return errm
	}

	// Verify the user is a moderator
	if errm := Verifier.UserCanModerateDomain(user, domainUser); errm != nil {
		return errm
	}

	// Verify it's a top-level comment
	if !comment.IsRoot() {
		return exmodels.ErrorNoRootComment
	}

	// Update the comment, if necessary
	b := conv.Value(params.Body.Sticky)
	if comment.IsSticky != b {
		if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
			if err := svc.Services.CommentService(tx).UpdateSticky(&comment.ID, b); err != nil {
				return err
			}

			// Post an audit record
			return audit(
				tx,
				user,
				params.HTTPRequest,
				svc.AuditCommentEvent(
					util.If(b, "comment.sticky", "comment.unsticky"),
					domain,
					page,
					comment,
					commentAuditDetails(comment)))
		}); err != nil {
			return newError(err)
		}

		// Notify websocket subscribers
		commentWebSocketNotify(page, comment, "sticky")
	}

	// Succeeded or no change
	return api_embed.NewEmbedCommentStickyNoContent()
}

func EmbedCommentUpdate(params api_embed.EmbedCommentUpdateParams, user *data.User) middleware.Responder {
	// Find the comment and related objects
	comment, page, domain, domainUser, errm := commentGetCommentPageDomainUser(data.UUIDOf(params.UUID), &user.ID)
	if errm != nil {
		return errm
	}

	// Check the user is allowed to update the comment
	if errm := Verifier.UserCanUpdateComment(&domain.ID, user, domainUser, comment); errm != nil {
		return errm
	}

	// Apply the new text before running the approval rules, which must judge what's going to be displayed
	if err := svc.Services.CommentService(nil).SetMarkdown(comment, params.Body.Markdown, &domain.ID, &user.ID); err != nil {
		return newError(err)
	}

	// If the comment was approved, check the need for moderation again
	wasCounted := comment.IsCounted()
	unapprove := false
	if !comment.IsPending && comment.IsApproved {
		// Run the approval rules
		if b, s, err := svc.Services.PerlustrationService().NeedsModeration(params.HTTPRequest, comment, domain, page, user, domainUser, true); err != nil {
			return newError(err)
		} else if b {
			unapprove = true
			comment.WithModerated(&user.ID, true, false, s)
		}
	}

	// When editing an own comment, it's possible to update the author's name: moderators+ can have a custom name if
	// it's allowed in domain config, so we either apply that, or remove the name override
	if comment.UserCreated.Valid &&
		comment.UserCreated.UUID == user.ID &&
		domainUser != nil &&
		(user.IsSuperuser || domainUser.CanModerate()) &&
		svc.Services.DomainConfigService(nil).GetBool(&domain.ID, data.DomainConfigKeyCommentCustomNameModerator) {
		comment.AuthorName = domainUser.CustomName
	}

	// Save the updated comment
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		cSvc := svc.Services.CommentService(tx)
		if err := cSvc.Edited(comment); err != nil {
			return err
		}

		// If the comment approval was revoked
		if unapprove {
			if err := cSvc.Moderated(comment); err != nil {
				return err
			}
		}

		// Record the action, unless the authors are editing their own comment, which is no moderation
		if comment.IsAuthoredBy(user) {
			return nil
		}

		// Post an audit record
		return audit(
			tx,
			user,
			params.HTTPRequest,
			svc.AuditCommentEvent("comment.edit", domain, page, comment, commentAuditDetails(comment)))
	}); err != nil {
		return newError(err)
	}

	// Update page/domain comment counts: an edit that cost the comment its approval also takes it out of the counts
	commentCountsUpdate(domain, page, wasCounted, comment.IsCounted())

	// Notify websocket subscribers
	commentWebSocketNotify(page, comment, "update")

	// Notify webhook subscribers. An edit that cost the comment its approval sends it back to the moderation queue
	// rather than rejecting it, so 'comment.updated', which carries isPending and pendingReason, is the whole story
	svc.Services.WebhookService(nil).EmitCommentUpdated(domain, page, comment)

	// Succeeded
	return api_embed.NewEmbedCommentUpdateOK().
		WithPayload(&api_embed.EmbedCommentUpdateOKBody{
			Comment: comment.ToDTO(domain.IsHTTPS, domain.Host, page.Path),
		})
}

func EmbedCommentVote(params api_embed.EmbedCommentVoteParams, user *data.User) middleware.Responder {
	// Find the comment and the related objects
	comment, page, domain, _, errm := commentGetCommentPageDomainUser(data.UUIDOf(params.UUID), &user.ID)
	if errm != nil {
		return errm
	}

	// Make sure voting is enabled
	if !svc.Services.DomainConfigService(nil).GetBool(&domain.ID, data.DomainConfigKeyEnableCommentVoting) {
		return exmodels.ErrorFeatureDisabled.WithDetails("comment voting")
	}

	// Make sure the user is not voting for their own comment
	if comment.UserCreated.UUID == user.ID {
		return exmodels.ErrorSelfVote
	}

	// Update the vote and the comment
	score, err := svc.Services.CommentService(nil).Vote(&comment.ID, &user.ID, *params.Body.Direction)
	if err != nil {
		return newError(err)
	}

	// Notify websocket subscribers
	commentWebSocketNotify(page, comment, "vote")

	// Succeeded
	return api_embed.NewEmbedCommentVoteOK().WithPayload(&api_embed.EmbedCommentVoteOKBody{Score: int64(score)})
}

// embedDomainGet fetches a domain (and a corresponding user) by domain ID, if provided, otherwise by host
func embedDomainGet(domainID *uuid.UUID, host string, userID *uuid.UUID) (*data.Domain, *data.DomainUser, *exmodels.Error) {
	// Use domain ID whenever provided
	if domainID != nil {
		if d, du, err := svc.Services.DomainService(nil).FindDomainUserByID(domainID, userID, false); err != nil {
			return nil, nil, newError(err)
		} else {
			// Succeeded
			return d, du, nil
		}
	}

	// No domain ID. It means the host is mandatory
	if host == "" {
		return nil, nil, exmodels.ErrorMissingPropertyValue.WithDetails("host")
	}

	// Fetch the domain and its user using the host value
	if d, du, err := svc.Services.DomainService(nil).FindDomainUserByHost(host, userID, false); errors.Is(err, svc.ErrNotFound) {
		// No domain found for this host
		return nil, nil, exmodels.ErrorUnknownHost

	} else if err != nil {
		// Any other error
		return nil, nil, newError(err)
	} else {
		// Succeeded
		return d, du, nil
	}
}

// embedLegalURL returns the URL of a legal document to link to in the embedded widget: the value from the given domain
// config, falling back to the instance-wide domain default, then to the static config value
func embedLegalURL(dc data.DynConfigMap, key data.DynConfigItemKey, staticURL string) string {
	return cmp.Or(
		dc.GetString(key),
		svc.Services.DynConfigService().GetString(data.ConfigKeyDomainDefaultsPrefix+key),
		staticURL)
}
