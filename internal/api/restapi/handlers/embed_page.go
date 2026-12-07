package handlers

import (
	"github.com/go-openapi/runtime/middleware"
	"github.com/go-openapi/swag/conv"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_embed"
	"gitlab.com/comentario/comentario/internal/data"
)

func EmbedPageUpdate(params api_embed.EmbedPageUpdateParams, user *data.User) middleware.Responder {
	// Fetch the page and the domain user
	page, domain, domainUser, errm := domainPageGetDomainUser(data.UUIDOf(params.UUID), user)
	if errm != nil {
		return errm
	}

	// Make sure the user is allowed to moderate page
	if errm := Verifier.UserCanModerateDomain(user, domainUser); errm != nil {
		return errm
	}

	// Update the page properties, if necessary
	ro := conv.Value(params.Body.IsReadonly)
	if page.IsReadonly != ro {
		oldPage := *page
		if errm := domainPageUpdateFetchTitle(domain, &oldPage, page.WithIsReadonly(ro), user, params.HTTPRequest); errm != nil {
			return errm
		}
	}

	// Succeeded
	return api_embed.NewEmbedPageUpdateNoContent()
}
