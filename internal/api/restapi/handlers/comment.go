package handlers

import (
	"fmt"
	"maps"
	"net/http"
	"slices"

	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/strfmt"
	"github.com/go-openapi/swag/conv"
	"github.com/google/uuid"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/models"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/persistence"
	"gitlab.com/comentario/comentario/internal/svc"
	"gitlab.com/comentario/comentario/internal/util"
)

func CommentCount(params api_general.CommentCountParams, user *data.User) middleware.Responder {
	// Extract domain ID
	domainID, errm := parseUUID(params.Domain)
	if errm != nil {
		return errm
	}

	// Extract page ID
	pageID, errm := parseUUIDPtr(params.PageID)
	if errm != nil {
		return errm
	}

	// Extract user ID
	userID, errm := parseUUIDPtr(params.UserID)
	if errm != nil {
		return errm
	}

	// Find the domain user, if any
	_, domainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(domainID, &user.ID, false)
	if err != nil {
		return newError(err)
	}

	// Fetch comments the user has access to
	cnt, err := svc.Services.CommentService(nil).Count(
		user,
		domainUser,
		domainID,
		pageID,
		userID,
		conv.Value(params.Approved),
		conv.Value(params.Pending),
		conv.Value(params.Rejected),
		conv.Value(params.Deleted))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewCommentCountOK().WithPayload(cnt)
}

func CommentDelete(params api_general.CommentDeleteParams, user *data.User) middleware.Responder {
	// Delete the comment
	if errm := commentDelete(params.UUID, user, params.HTTPRequest); errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewCommentDeleteNoContent()
}

func CommentGet(params api_general.CommentGetParams, user *data.User) middleware.Responder {
	// Find the comment and related objects
	comment, page, domain, domainUser, errm := commentGetCommentPageDomainUser(params.UUID, &user.ID)
	if errm != nil {
		return errm
	}

	// Find the comment author, if any
	var cr *models.Commenter
	if comment.UserCreated.Valid && comment.UserCreated.UUID != data.AnonymousUser.ID {
		if u, du, err := svc.Services.UserService(nil).FindDomainUserByID(&comment.UserCreated.UUID, &domain.ID); err != nil {
			return newError(err)
		} else {
			cr = u.
				CloneWithClearance(user.IsSuperuser, domainUser.IsAnOwner(), domainUser.IsAModerator()).
				ToCommenter(du.IsACommenter(), du.IsAModerator())
		}
	}

	// If the current user is an owner or a superuser
	var um, ud, ue *models.User
	if user.IsSuperuser || domainUser.IsAnOwner() {
		// Fetch the user moderated, if any
		if comment.UserModerated.Valid {
			if u, err := svc.Services.UserService(nil).FindUserByID(&comment.UserModerated.UUID); err != nil {
				return newError(err)
			} else {
				um = u.CloneWithClearance(user.IsSuperuser, true, true).ToDTO()
			}
		}
		// Fetch the user deleted, if any
		if comment.IsDeleted && comment.UserDeleted.Valid {
			if u, err := svc.Services.UserService(nil).FindUserByID(&comment.UserDeleted.UUID); err != nil {
				return newError(err)
			} else {
				ud = u.CloneWithClearance(user.IsSuperuser, true, true).ToDTO()
			}
		}
		// Fetch the user edited, if any
		if comment.UserEdited.Valid {
			if u, err := svc.Services.UserService(nil).FindUserByID(&comment.UserEdited.UUID); err != nil {
				return newError(err)
			} else {
				ue = u.CloneWithClearance(user.IsSuperuser, true, true).ToDTO()
			}
		}
	}

	// Succeeded
	return api_general.NewCommentGetOK().
		WithPayload(&api_general.CommentGetOKBody{
			Comment:   comment.CloneWithClearance(user, domainUser).ToDTO(domain.IsHTTPS, domain.Host, page.Path),
			Commenter: cr,
			Deleter:   ud,
			Editor:    ue,
			Moderator: um,
			Page:      page.CloneWithClearance(user.IsSuperuser, domainUser.IsAnOwner()).ToDTO(),
		})
}

func CommentList(params api_general.CommentListParams, user *data.User) middleware.Responder {
	// Extract domain ID
	domainID, errm := parseUUID(params.Domain)
	if errm != nil {
		return errm
	}

	// Extract page ID
	pageID, errm := parseUUIDPtr(params.PageID)
	if errm != nil {
		return errm
	}

	// Extract user ID
	userID, errm := parseUUIDPtr(params.UserID)
	if errm != nil {
		return errm
	}

	// Find the domain user, if any
	_, domainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(domainID, &user.ID, false)
	if err != nil {
		return newError(err)
	}

	// Fetch comments the user has access to
	cs, crMap, err := svc.Services.CommentService(nil).ListWithCommenters(
		user,
		domainUser,
		domainID,
		pageID,
		userID,
		nil,
		conv.Value(params.Approved),
		conv.Value(params.Pending),
		conv.Value(params.Rejected),
		conv.Value(params.Deleted),
		false,
		conv.Value(params.Filter),
		conv.Value(params.SortBy),
		data.SortDirection(conv.Value(params.SortDesc)),
		data.PageIndex(params.Page))
	if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewCommentListOK().WithPayload(&api_general.CommentListOKBody{
		Commenters: slices.Collect(maps.Values(crMap)),
		Comments:   cs,
	})
}

func CommentModerate(params api_general.CommentModerateParams, user *data.User) middleware.Responder {
	// Update the comment
	if errm := commentModerate(params.UUID, user, params.HTTPRequest, conv.Value(params.Body.Pending), conv.Value(params.Body.Approve)); errm != nil {
		return errm
	}

	// Succeeded
	return api_general.NewCommentModerateNoContent()
}

// commentCountsUpdate brings the comment counters of the given domain and page in line with a change in the
// countability of a single comment (see data.Comment.IsCounted), in the background, ignoring any errors
func commentCountsUpdate(domain *data.Domain, page *data.DomainPage, countedBefore, countedAfter bool) {
	// Nothing to do if the comment's countability hasn't changed
	if countedBefore == countedAfter {
		return
	}

	// The comment has either entered or left the counted set
	inc := util.If(countedAfter, 1, -1)
	go func() {
		_ = svc.Services.PageService(nil).IncrementCounts(&page.ID, inc, 0)
		_ = svc.Services.DomainService(nil).IncrementCounts(&domain.ID, inc, 0)
	}()
}

// commentDelete verifies the user is allowed to delete a comment (specified by its ID) and deletes it
func commentDelete(commentUUID strfmt.UUID, user *data.User, r *http.Request) *exmodels.Error {
	// Find the comment and related objects
	comment, page, domain, domainUser, errm := commentGetCommentPageDomainUser(commentUUID, &user.ID)
	if errm != nil {
		return errm
	}

	// Check the user is allowed to delete the comment
	if errm := Verifier.UserCanDeleteComment(&domain.ID, user, domainUser, comment); errm != nil {
		return errm
	}

	// Mark the comment deleted
	wasCounted := comment.IsCounted()
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.CommentService(tx).MarkDeleted(comment, &user.ID); err != nil {
			return err
		}

		// Record the action, unless the authors are deleting their own comment, which is no moderation
		if comment.IsAuthoredBy(user) {
			return nil
		}
		return audit(tx, user, r, svc.AuditCommentEvent("comment.delete", domain, page, comment, commentAuditDetails(comment)))
	}); err != nil {
		return newError(err)
	}

	// Update page/domain comment counts: a comment that wasn't counted (pending or rejected) doesn't decrement anything
	commentCountsUpdate(domain, page, wasCounted, comment.IsCounted())

	// Notify websocket subscribers
	commentWebSocketNotify(page, comment, "delete")

	// Notify webhook subscribers
	svc.Services.WebhookService(nil).EmitCommentDeleted(domain, page, comment)

	// Succeeded
	return nil
}

// commentGetCommentPageDomainUser finds and returns a Comment, DomainPage and Domain by a string comment ID. Also tries
// to find and return a DomainUser that corresponds to the given curUserID, returning nil if no such domain user exists
func commentGetCommentPageDomainUser(commentUUID strfmt.UUID, curUserID *uuid.UUID) (*data.Comment, *data.DomainPage, *data.Domain, *data.DomainUser, *exmodels.Error) {
	// Parse comment ID
	if commentID, errm := parseUUID(commentUUID); errm != nil {
		return nil, nil, nil, nil, errm

		// Find the comment
	} else if comment, err := svc.Services.CommentService(nil).FindByID(commentID); err != nil {
		return nil, nil, nil, nil, newError(err)

		// Find the domain page
	} else if page, err := svc.Services.PageService(nil).FindByID(&comment.PageID); err != nil {
		return nil, nil, nil, nil, newError(err)

		// Fetch the domain and the user
	} else if domain, curDomainUser, err := svc.Services.DomainService(nil).FindDomainUserByID(&page.DomainID, curUserID, false); err != nil {
		return nil, nil, nil, nil, newError(err)

	} else {
		// Succeeded
		return comment, page, domain, curDomainUser, nil
	}
}

// commentModerate verifies the user is allowed to moderate a comment (specified by its ID) and updates it
func commentModerate(commentUUID strfmt.UUID, curUser *data.User, r *http.Request, pending, approve bool) *exmodels.Error {
	// Find the comment and related objects
	comment, page, domain, curDomainUser, errm := commentGetCommentPageDomainUser(commentUUID, &curUser.ID)
	if errm != nil {
		return errm
	}

	// Verify the user is a domain moderator
	if errm := Verifier.UserCanModerateDomain(curUser, curDomainUser); errm != nil {
		return errm
	}

	// Determine the pending reason (if pending)
	reason := ""
	if pending {
		reason = fmt.Sprintf("Set to pending by %s <%s>", curUser.Name, curUser.Email)
	}

	// Update the comment's state in the database
	wasCounted := comment.IsCounted()
	comment.WithModerated(&curUser.ID, pending, approve, reason)
	if err := svc.Services.WithTx(func(tx *persistence.DatabaseTx) error {
		if err := svc.Services.CommentService(tx).Moderated(comment); err != nil {
			return err
		}

		// Record the action
		action := "comment.reject"
		switch {
		case pending:
			action = "comment.pending"
		case approve:
			action = "comment.approve"
		}
		return audit(tx, curUser, r, svc.AuditCommentEvent(action, domain, page, comment, commentAuditDetails(comment)))
	}); err != nil {
		return newError(err)
	}

	// Update page/domain comment counts: approving a comment adds it to them, and unapproving removes it again
	commentCountsUpdate(domain, page, wasCounted, comment.IsCounted())

	// Notify the comment author about the status change, in the background
	go func() { _ = sendCommentStatusNotifications(domain, page, comment) }()

	// Notify websocket subscribers
	commentWebSocketNotify(page, comment, "update")

	// Notify webhook subscribers
	svc.Services.WebhookService(nil).EmitCommentModerated(domain, page, comment)

	// Succeeded
	return nil
}

// commentWebSocketNotify notifies websocket subscribers about a change in the given comment, in background
func commentWebSocketNotify(page *data.DomainPage, comment *data.Comment, action string) {
	ws := svc.Services.WebSocketsService()
	if ws.Active() {
		go ws.Send(&page.DomainID, &comment.ID, data.NullUUIDPtr(&comment.ParentID), page.Path, action)
	}
}

// commentAuditDetails returns the details of an audit entry about the given comment: whose it is, and where it sits. A
// registered author is only identified by their ID, which leaves no personal data to scrub from the entry once they're
// deleted; the name is recorded for an unregistered one, who has no account to tell them by
func commentAuditDetails(c *data.Comment) data.AuditDetails {
	m := data.AuditDetails{"pageId": c.PageID}
	if c.IsAnonymous() {
		m["authorName"] = c.AuthorName
	} else {
		m["authorId"] = c.UserCreated.UUID
	}
	return m
}
