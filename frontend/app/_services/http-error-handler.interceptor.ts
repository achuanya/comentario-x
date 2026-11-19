import { inject, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { PrincipalService } from './principal.service';
import { NoticeService } from './notice.service';
import { AuthService } from './auth.service';
import { Paths } from '../_utils/consts';
import { Utils } from '../_utils/utils';

/** HTTP context token that, when set to false, inhibits the standard error handling (error notices and such). */
export const HTTP_ERROR_HANDLING = new HttpContextToken<boolean>(() => true);

/** HTTP context token listing the IDs of the server errors the standard error handling must leave alone. */
export const HTTP_ERROR_IGNORED_IDS = new HttpContextToken<readonly string[]>(() => []);

/** Key of the modal notice telling the user they've been signed out. */
const SIGNED_OUT_KEY = 'signed-out';

/**
 * Whether the given URL is that of an authentication page (login, signup and the like).
 */
const isAuthUrl = (url: string) => (Object.values(Paths.auth) as string[]).includes(url.split(/[?#;]/)[0]);

/**
 * Navigate to the login page, remembering the current URL as a return route unless it's an authentication page, where
 * returning to after a login makes no sense (and which keeps the return route already remembered, if any).
 */
const goLogin = (injector: Injector) => {
    // Resolved on click: AuthService makes HTTP calls, which go through this interceptor
    const router = injector.get(Router);
    if (!isAuthUrl(router.url)) {
        injector.get(AuthService).afterLoginRedirectUrl = router.url;
    }
    router.navigate([Paths.auth.login]);
};

/**
 * HTTP interceptor function that catches errors from HTTP requests and displays a corresponding error notice, keyed by
 * the request's method and URL, so that retrying a failing request doesn't stack copies of the same error.
 */
export const httpErrorHandlerInterceptor: HttpInterceptorFn = (req, next) => {
    // Inject the dependencies
    const noticeSvc = inject(NoticeService);
    const principalSvc = inject(PrincipalService);
    const injector = inject(Injector);

    // Run the original handler(s)
    return next(req)
        .pipe(catchError((error: HttpErrorResponse) => {
            // If we're not to bypass the error handling, for any error or this one
            if (req.context.get(HTTP_ERROR_HANDLING) && !req.context.get(HTTP_ERROR_IGNORED_IDS).includes(error.error?.id)) {
                const errorId = error.error?.id;
                const details = error.error?.details;
                const key     = `${req.method} ${req.urlWithParams}`;

                // Client-side error
                if (error.error instanceof ErrorEvent) {
                    noticeSvc.error({key, messageId: errorId, errorCode: -1, details, error: error.error});

                // 401 Unauthorized from the backend, meaning the user isn't logged in
                } else if (Utils.isUnauthenticated(error.status, errorId)) {
                    // A logged-in user has been signed out: they must log in again before going on. Concurrent requests
                    // failing the same way find the user already gone, and the modal notice already up
                    if (principalSvc.principal() || noticeSvc.modal().some(n => n.key === SIGNED_OUT_KEY)) {
                        noticeSvc.raise({
                            key:       SIGNED_OUT_KEY,
                            placement: 'modal',
                            severity:  'warning',
                            dismissal: 'none',
                            title:     $localize`Signed out`,
                            messageId: errorId,
                            errorCode: 401,
                            details,
                            actions:   [{label: $localize`Log in`, primary: true, callback: () => goLogin(injector)}],
                        });

                    // Otherwise just tell them they have to log in, unless they're on an authentication page already,
                    // which is where logging in happens (a request still under way when they answered the modal above,
                    // say)
                    } else if (!isAuthUrl(injector.get(Router).url)) {
                        noticeSvc.info({
                            key,
                            messageId: errorId,
                            errorCode: 401,
                            details,
                            actions:   [{label: $localize`Log in`, primary: true, callback: () => goLogin(injector)}],
                        });
                    }

                    // Remove the current principal, since the user isn't logged in (anymore)
                    principalSvc.setPrincipal(undefined);

                // Any other server-side error
                } else {
                    noticeSvc.error({key, messageId: errorId, errorCode: error.status, details, error});
                }
            }

            // Rethrow the error
            return throwError(() => error);
        }));
};
