package handlers

import (
	"errors"

	"github.com/go-openapi/runtime/middleware"
	"gitlab.com/comentario/comentario/internal/api/exmodels"
	"gitlab.com/comentario/comentario/internal/api/restapi/operations/api_general"
	"gitlab.com/comentario/comentario/internal/svc"
)

func AuthCaptchaChallenge(params api_general.AuthCaptchaChallengeParams) middleware.Responder {
	// Issue a challenge for the Administration UI
	ch, err := svc.Services.CaptchaService().Challenge(nil, svc.CaptchaAction(params.Action))
	if errors.Is(err, svc.ErrCaptchaNoChallenge) {
		return exmodels.ErrorFeatureDisabled.WithDetails("no proof-of-work CAPTCHA is required for this action")
	} else if err != nil {
		return newError(err)
	}

	// Succeeded
	return api_general.NewAuthCaptchaChallengeOK().WithPayload(ch)
}
