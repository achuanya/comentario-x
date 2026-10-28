import { inject, Service } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router, UrlSegment, UrlTree } from '@angular/router';
import { AuthService } from '../_services/auth.service';
import { Paths } from '../_utils/consts';
import { Utils } from '../_utils/utils';
import { NoticeService } from '../_services/notice.service';
import { PrincipalService } from '../_services/principal.service';

/**
 * Guard class that verifies various authentication and authorisation aspects.
 */
@Service()
export class AuthGuard {

    private readonly router = inject(Router);
    private readonly authSvc = inject(AuthService);
    private readonly noticeSvc = inject(NoticeService);
    private readonly principalSvc = inject(PrincipalService);

    static readonly hasTokenInNavigation:    CanActivateFn = () => inject(AuthGuard).hasTokenInNavigation();
    static readonly isAuthenticatedMatch:    CanMatchFn    = (_route, segments) => inject(AuthGuard).isAuthenticatedMatch(segments);
    static readonly isAuthenticatedActivate: CanActivateFn = (_route, state) => inject(AuthGuard).isAuthenticated(state.url);
    static readonly isUnauthenticated:       CanActivateFn = () => inject(AuthGuard).isUnauthenticated();

    /**
     * Redirect to home unless there's a token available in the current navigation state.
     */
    hasTokenInNavigation(): true | UrlTree {
        if (!Utils.isHexToken(this.router.currentNavigation()?.extras?.state?.token)) {
            // Add a notice
            this.noticeSvc.error({messageId: 'bad-token', carryOver: true});
            // Redirect to home
            return this.router.parseUrl(Paths.home);
        }
        return true;
    }

    /**
     * Check whether the user is authenticated and return either true or the login route in a Promise.
     */
    async isAuthenticated(url: string): Promise<boolean | UrlTree> {
        // User authenticated
        if (await this.principalSvc.principalAsync) {
            return true;
        }

        // Not authenticated: store the original URL and redirect to login
        this.authSvc.afterLoginRedirectUrl = url;
        return this.router.parseUrl(Paths.auth.login);
    }

    /**
     * Check whether the user is authenticated when matching a route, remembering the full URL of the current
     * navigation, query params included, to come back to after login.
     * @param segments Segments being matched, only used as a fallback when there's no current navigation.
     */
    isAuthenticatedMatch(segments: UrlSegment[]): Promise<boolean | UrlTree> {
        const nav = this.router.currentNavigation();
        return this.isAuthenticated(nav ? this.router.serializeUrl(nav.extractedUrl) : segments.map(u => u.path).join('/'));
    }

    /**
     * Check whether the user is not authenticated and return either true or the dashboard route.
     */
    async isUnauthenticated(): Promise<boolean | UrlTree> {
        return !await this.principalSvc.principalAsync || this.router.parseUrl(Paths.manage.dashboard);
    }
}
