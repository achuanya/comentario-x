package handlers

import (
	"errors"

	"github.com/go-openapi/runtime/middleware"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_embed"
	"gitlab.com/comentario/comentario/internal/data"
	"gitlab.com/comentario/comentario/internal/svc"
)

func EmbedCaptchaChallenge(params api_embed.EmbedCaptchaChallengeParams) middleware.Responder {
	// Find the domain
	domain, errm := domainGet(data.UUIDOf(params.Domain))
	if errm != nil {
		return errm
	}

	// Validate the request origin against the domain's allowed origins
	if errm := Verifier.DomainOrigin(domain, params.HTTPRequest); errm != nil {
		return errm
	}

	// Issue a challenge
	ch, err := svc.Services.CaptchaService().Challenge(domain, svc.CaptchaAction(params.Action))
	if errors.Is(err, svc.ErrCaptchaNoChallenge) {
		return exmodels.ErrorFeatureDisabled.WithDetails("no proof-of-work CAPTCHA is required for this action")
	} else if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_embed.NewEmbedCaptchaChallengeOK().WithPayload(ch)
}
