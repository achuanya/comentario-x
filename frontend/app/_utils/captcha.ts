import { HttpErrorResponse } from '@angular/common/http';
import { CaptchaChallenge, CaptchaInfo } from '../../generated-api';
import { powEncodeSolution, powSolveInChunks } from '../../../shared/pow';

/** Third-party CAPTCHA provider, which renders its own challenge. */
export type WidgetCaptchaProvider = Exclude<CaptchaInfo.ProviderEnum, 'pow'>;

/** Turnstile and hCaptcha globals, the parts of them in use. */
export interface RenderingCaptchaApi {
    render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
    reset(widgetId?: string): void;
    remove(widgetId: string): void;
}

/** reCAPTCHA v3 global, the parts of it in use. */
export interface RecaptchaApi {
    ready(cb: () => void): void;
    execute(siteKey: string, options: {action: string}): Promise<string>;
}

/**
 * Helpers for solving CAPTCHA challenges in the Administration UI.
 */
export class CaptchaUtils {

    /** URLs of the third-party providers' scripts. */
    static readonly ScriptUrls: Record<WidgetCaptchaProvider, (siteKey: string) => string> = {
        turnstile: () => 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        // Don't let hCaptcha pose as reCAPTCHA
        hcaptcha:  () => 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
        recaptcha3: siteKey => `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`,
    };

    /** IDs of the errors the server returns for a missing or wrong CAPTCHA solution. */
    static readonly ErrorIds: readonly string[] = ['captcha-required', 'captcha-failed'];

    /** Number of hashes computed between yielding to the event loop when solving proof of work. */
    static readonly PowChunkSize = 2000;

    /** Scripts loaded or being loaded, by URL. */
    private static readonly scripts = new Map<string, Promise<void>>();

    /**
     * Load the script from the given URL, unless it's loaded already.
     */
    static loadScript(url: string): Promise<void> {
        let p = this.scripts.get(url);
        if (!p) {
            p = new Promise<void>((resolve, reject) => {
                const el = document.createElement('script');
                el.src = url;
                el.async = true;
                el.onload = () => resolve();
                el.onerror = () => {
                    // Allow another attempt later
                    this.scripts.delete(url);
                    el.remove();
                    reject(new Error(`Failed to load ${url}`));
                };
                document.head.appendChild(el);
            });
            this.scripts.set(url, p);
        }
        return p;
    }

    /**
     * Return the CAPTCHA the server asks to solve in the given error, or undefined if it's no CAPTCHA error, or its
     * details don't name a provider. The details of such an error are a JSON object with the provider ID and, if the
     * provider needs one, the site key.
     * @param err Error to examine.
     */
    static demandedCaptcha(err: unknown): CaptchaInfo | undefined {
        if (!(err instanceof HttpErrorResponse) || !this.ErrorIds.includes(err.error?.id) || typeof err.error?.details !== 'string') {
            return undefined;
        }
        try {
            const d = JSON.parse(err.error.details);
            if (typeof d?.provider === 'string' && d.provider) {
                return {provider: d.provider, siteKey: typeof d.siteKey === 'string' ? d.siteKey : undefined, actions: []};
            }
        } catch {
            // Malformed details
        }
        return undefined;
    }

    /**
     * Solve the given proof-of-work challenge and return the solution, encoded the way the server expects it. Uses the
     * same solver as the embedded comments, which, unlike crypto.subtle, works on plain-HTTP pages, too.
     * @param ch Challenge to solve.
     */
    static async solvePow(ch: CaptchaChallenge): Promise<string> {
        if (ch.algorithm !== 'SHA-256') {
            throw new Error(`Unsupported CAPTCHA algorithm: ${ch.algorithm}`);
        }
        const n = await powSolveInChunks(ch, this.PowChunkSize);
        if (n < 0) {
            throw new Error('Failed to solve the CAPTCHA challenge');
        }
        return powEncodeSolution(ch, n);
    }
}
