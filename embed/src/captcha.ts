import { powEncodeSolution, PowChallenge, powSolveInChunks, powSolveRange } from '../../shared/pow';

/**
 * Action that can be protected by a CAPTCHA challenge. Login is only protected once the account has had a number of
 * failed attempts, which the server tells by asking for a solution, so it's never listed in CaptchaInfo.actions.
 */
export type CaptchaAction = 'unregisteredComment' | 'signup' | 'login';

/** CAPTCHA provider: the built-in proof of work, or a third-party service. */
export type CaptchaProvider = 'pow' | 'turnstile' | 'hcaptcha' | 'recaptcha3';

/** CAPTCHA in effect on a domain. */
export interface CaptchaInfo {
    /** CAPTCHA provider. */
    readonly provider: CaptchaProvider;
    /** Site key of the provider, if it needs one. */
    readonly siteKey?: string;
    /** Actions that require solving a CAPTCHA challenge. */
    readonly actions: CaptchaAction[];
}

/**
 * Solver of proof-of-work challenges. It runs in a Web Worker, so that the page stays responsive, and falls back to the
 * main thread, in small chunks, wherever a worker can't be started, for instance when the page's Content Security
 * Policy doesn't allow workers from blob: URLs.
 */
export class PowSolver {

    /** Number of hashes computed at a time when solving on the main thread. */
    static readonly ChunkSize = 2000;

    /**
     * Solve the given challenge and return the solution, encoded the way the server expects it.
     * @param ch Challenge to solve.
     * @param useWorker Whether to try solving in a Web Worker.
     */
    static async solve(ch: PowChallenge, useWorker = true): Promise<string> {
        if (ch.algorithm !== 'SHA-256') {
            throw new Error(`Unsupported CAPTCHA algorithm: ${ch.algorithm}`);
        }

        // Look for the number
        let n: number | undefined;
        if (useWorker) {
            n = await this.solveInWorker(ch);
        }
        if (n === undefined) {
            n = await powSolveInChunks(ch, this.ChunkSize);
        }
        if (n < 0) {
            throw new Error('Failed to solve the CAPTCHA challenge');
        }
        return powEncodeSolution(ch, n);
    }

    /**
     * Solve the given challenge in a Web Worker. Return the found number, or undefined if the worker couldn't run.
     */
    private static solveInWorker(ch: PowChallenge): Promise<number | undefined> {
        if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') {
            return Promise.resolve(undefined);
        }
        return new Promise(resolve => {
            let url: string | undefined;
            let worker: Worker | undefined;
            const done = (n: number | undefined) => {
                worker?.terminate();
                if (url) {
                    URL.revokeObjectURL(url);
                }
                resolve(n);
            };
            try {
                const src =
                    `var powSolveRange = ${powSolveRange.toString()};\n` +
                    'onmessage = function (e) { postMessage(powSolveRange(e.data.challenge, e.data.salt, 0, e.data.maxNumber)); };';
                url = URL.createObjectURL(new Blob([src], {type: 'text/javascript'}));
                worker = new Worker(url);
                worker.onmessage = e => done(typeof e.data === 'number' ? e.data : undefined);
                // A worker blocked by the CSP may fail asynchronously
                worker.onerror = e => {
                    e.preventDefault();
                    done(undefined);
                };
                worker.postMessage({challenge: ch.challenge, salt: ch.salt, maxNumber: ch.maxNumber});
            } catch {
                // Workers aren't allowed
                done(undefined);
            }
        });
    }
}

/** Third-party CAPTCHA provider, which renders its own challenge. */
export type WidgetCaptchaProvider = Exclude<CaptchaProvider, 'pow'>;

/** Widget of a third-party provider, rendered for solving a challenge. */
export interface CaptchaWidget {
    /** Promise that resolves with the solution, or rejects if the challenge fails. */
    readonly token: Promise<string>;
    /** Remove the widget. */
    remove(): void;
}

/** Turnstile and hCaptcha globals, the parts of them in use. */
interface RenderingCaptchaApi {
    render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
    remove(widgetId: string): void;
}

/** reCAPTCHA v3 global, the parts of it in use. */
interface RecaptchaApi {
    ready(cb: () => void): void;
    execute(siteKey: string, options: {action: string}): Promise<string>;
}

/**
 * Challenges of the third-party providers: Cloudflare Turnstile, hCaptcha, and Google reCAPTCHA v3. Their scripts are
 * only loaded when a challenge is to be solved, so merely viewing a page contacts no third party.
 */
export class WidgetCaptcha {

    /** URLs of the providers' scripts. */
    static readonly ScriptUrls: Record<WidgetCaptchaProvider, (siteKey: string) => string> = {
        turnstile: () => 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        // Don't let hCaptcha pose as reCAPTCHA
        hcaptcha:  () => 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
        recaptcha3: siteKey => `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`,
    };

    /** Scripts loaded or being loaded, by URL. */
    private static readonly scripts = new Map<string, Promise<void>>();

    /**
     * Return whether the given provider shows its challenge in a container on the page, as opposed to being invisible.
     */
    static isVisible(provider: CaptchaProvider): boolean {
        return provider === 'turnstile' || provider === 'hcaptcha';
    }

    /**
     * Load the provider's script, if it isn't yet, and render its challenge.
     * @param info CAPTCHA in effect.
     * @param action Action the challenge is solved for.
     * @param container Element to render the challenge in. Only used by the visible providers.
     */
    static async render(info: CaptchaInfo, action: CaptchaAction, container?: HTMLElement): Promise<CaptchaWidget> {
        const provider = info.provider;
        if (provider === 'pow' || !this.ScriptUrls[provider]) {
            throw new Error(`Not a third-party CAPTCHA provider: ${provider}`);
        }
        const siteKey = info.siteKey ?? '';
        await this.loadScript(this.ScriptUrls[provider](siteKey));

        // reCAPTCHA v3 is invisible: it executes on demand
        const w = window as any;
        if (provider === 'recaptcha3') {
            const api = w.grecaptcha as RecaptchaApi;
            return {
                token:  new Promise<void>(resolve => api.ready(resolve)).then(() => api.execute(siteKey, {action})),
                remove: () => void 0,
            };
        }

        // Turnstile and hCaptcha render their challenge in the container
        if (!container) {
            throw new Error(`A container is required to render ${provider} challenge`);
        }
        const api = (provider === 'turnstile' ? w.turnstile : w.hcaptcha) as RenderingCaptchaApi;
        let widgetId: string | undefined;
        const token = new Promise<string>((resolve, reject) => {
            const fail = (what: string) => (code?: unknown) => {
                reject(new Error(`${provider} challenge ${what}${code ? `: ${code}` : ''}`));
                // Tell Turnstile the error is handled
                return true;
            };
            widgetId = api.render(container, {
                sitekey:            siteKey,
                // Only Turnstile knows of actions, hCaptcha ignores it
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
}
