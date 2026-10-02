import { Component, DestroyRef, inject } from '@angular/core';
import { Router } from '@angular/router';
import { NgClass } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { ConfigService } from '../../../_services/config.service';
import { ApiGeneralService, Configuration, FederatedIdentityProvider } from '../../../../generated-api';
import { NoticeService } from '../../../_services/notice.service';
import { AuthService } from '../../../_services/auth.service';
import { Paths } from '../../../_utils/consts';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { IdentityProviderIconComponent } from '../../tools/identity-provider-icon/identity-provider-icon.component';
import { processingStatus } from '../../../_utils/processing-status';

/** How long the user is given to complete the login in the popup, in milliseconds. */
export const POPUP_LOGIN_TIMEOUT_MS = 2 * 60 * 1000;

/** How often the popup is checked for being closed, in milliseconds. */
const POPUP_POLL_INTERVAL_MS = 500;

@Component({
    selector: 'app-federated-login',
    templateUrl: './federated-login.component.html',
    imports: [
        SpinnerDirective,
        IdentityProviderIconComponent,
        NgClass,
    ],
})
export class FederatedLoginComponent {

    readonly federatedIdps = inject(ConfigService).staticConfig.federatedIdps;

    private readonly router     = inject(Router);
    private readonly api        = inject(ApiGeneralService);
    private readonly noticeSvc  = inject(NoticeService);
    private readonly authSvc    = inject(AuthService);
    private readonly destroyRef = inject(DestroyRef);

    private readonly apiPath = inject(Configuration).basePath;

    readonly loggingIn = processingStatus();

    async loginWith(idp: string) {
        let loggedIn: boolean;
        try {
            loggedIn = await this.loggingIn.run(this.authenticate(idp));
        } catch (error) {
            // Show a notice on a failed authentication
            this.noticeSvc.error({messageId: 'oauth-login-failed', error});
            return;
        }

        // The user is supposed to be authenticated now. Go to the previously stored URL, if any, or otherwise to the
        // Dashboard
        if (loggedIn) {
            await this.router.navigateByUrl(this.authSvc.afterLoginRedirectUrl || Paths.manage.dashboard);
        }
    }

    getButtonClass(provider: FederatedIdentityProvider) {
        return provider.id.startsWith('oidc:') ? 'btn-dark' : `btn-${provider.id}`;
    }

    /**
     * Authenticate the user with the given identity provider in a popup. Resolves to whether the user has been logged
     * in, false meaning the attempt has been given up on (the popup couldn't be opened, or the user has left the page).
     * @param idp ID of the identity provider to authenticate with.
     */
    private async authenticate(idp: string): Promise<boolean> {
        // Request a new, anonymous login token
        const {token} = await firstValueFrom(this.api.authLoginTokenNew());

        // Open a login popup
        const popup = window.open(`${this.apiPath}/oauth/${idp}?token=${token}`, '_blank', 'popup,width=800,height=600');
        if (!popup) {
            this.noticeSvc.error('oauth-popup-failed');
            return false;
        }

        // Wait for the user to complete the login, which closes the popup
        if (!await this.popupClosed(popup)) {
            return false;
        }

        // If the authentication was successful, the token is now bound to the user. Use it for the token-based login,
        // skipping error handling
        await firstValueFrom(this.authSvc.loginViaToken(token!, true));
        return true;
    }

    /**
     * Wait for the given popup to be closed. Resolves to true once it is, or false if the component is destroyed first;
     * rejects if the user doesn't complete the login within POPUP_LOGIN_TIMEOUT_MS.
     */
    private popupClosed(popup: Window): Promise<boolean> {
        return new Promise((resolve, reject) => {
            const deadline = Date.now() + POPUP_LOGIN_TIMEOUT_MS;
            const finish = (settle: () => void) => {
                clearInterval(interval);
                unregister();
                settle();
            };
            const interval = setInterval(
                () => {
                    if (popup.closed) {
                        finish(() => resolve(true));
                    } else if (Date.now() >= deadline) {
                        finish(() => reject(new Error('The login timed out')));
                    }
                },
                POPUP_POLL_INTERVAL_MS);

            // Stop on leaving the component
            const unregister = this.destroyRef.onDestroy(() => finish(() => resolve(false)));
        });
    }
}
