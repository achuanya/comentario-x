import { CaptchaDemand, CaptchaProvider, CaptchaScripts, isVisibleCaptcha } from '../../shared/captcha';

export { PowSolver } from '../../shared/captcha';
export type { CaptchaProvider } from '../../shared/captcha';

/**
 * Action that can be protected by a CAPTCHA challenge. Login is only protected once the account has had a number of
 * failed attempts, which the server tells by asking for a solution, so it's never listed in CaptchaInfo.actions.
 */
export type CaptchaAction = 'unregisteredComment' | 'signup' | 'login';

/** CAPTCHA in effect on a domain. */
export interface CaptchaInfo extends CaptchaDemand {
    /** Actions that require solving a CAPTCHA challenge. */
    readonly actions: CaptchaAction[];
}

/** Widget of a third-party provider, rendered for solving a challenge. */
export interface CaptchaWidget {
    /** Promise that resolves with the solution, or rejects if the challenge fails. */
    readonly token: Promise<string>;
    /** Remove the widget. */
    remove(): void;
}

/**
 * Challenges of the third-party providers: Cloudflare Turnstile, hCaptcha, and Google reCAPTCHA v2 and v3.
 */
export class WidgetCaptcha {

    /**
     * Return whether the given provider shows its challenge in a container on the page, as opposed to being invisible.
     */
    static isVisible(provider: CaptchaProvider): boolean {
        return isVisibleCaptcha(provider);
    }

    /**
     * Load the provider's script, if it isn't yet, and render its challenge.
     * @param info CAPTCHA in effect.
     * @param action Action the challenge is solved for.
     * @param container Element to render the challenge in. Only used by the visible providers.
     */
    static async render(info: CaptchaDemand, action: CaptchaAction, container?: HTMLElement): Promise<CaptchaWidget> {
        const provider = info.provider;
        const siteKey = info.siteKey ?? '';

        // reCAPTCHA v3 is invisible: it executes on demand
        if (provider === 'recaptcha3') {
            return {token: CaptchaScripts.recaptcha3Token(siteKey, action), remove: () => void 0};
        }
        if (!isVisibleCaptcha(provider)) {
            throw new Error(`Not a third-party CAPTCHA provider: ${provider}`);
        }

        // Turnstile, hCaptcha, and reCAPTCHA v2 render their challenge in the container
        const api = await CaptchaScripts.renderingApi(provider, siteKey);
        if (!container) {
            throw new Error(`A container is required to render ${provider} challenge`);
        }
        let widgetId: string | undefined;
        const token = new Promise<string>((resolve, reject) => {
            const fail = (what: string) => (code?: unknown) => {
                reject(new Error(`${provider} challenge ${what}${code ? `: ${code}` : ''}`));
                // Tell Turnstile the error is handled
                return true;
            };
            widgetId = api.render(container, {
                sitekey:            siteKey,
                // Only Turnstile knows of actions, the others ignore it
                ...provider === 'turnstile' ? {action} : {},
                'callback':         resolve,
                'error-callback':   fail('failed'),
                'expired-callback': fail('expired'),
                'timeout-callback': fail('timed out'),
            });
        });
        return {
            token,
            remove: () => {
                if (widgetId !== undefined) {
                    try {
                        api.remove(widgetId);
                    } catch {
                        // Already gone
                    }
                }
            },
        };
    }
}
