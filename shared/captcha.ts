/*
 * CAPTCHA plumbing shared by the embedded comments and the Administration UI: the providers' scripts and globals, the
 * proof-of-work solver, and the parsing of the server's demand for a solution. It's framework-free, and knows nothing
 * of either side's HTTP client.
 */

import { powEncodeSolution, PowChallenge, powSolveInChunks, powSolveRange } from './pow';

/** CAPTCHA provider: the built-in proof of work, or a third-party service. */
export type CaptchaProvider = 'pow' | 'turnstile' | 'hcaptcha' | 'recaptcha3';

/** Third-party CAPTCHA provider, which renders its own challenge. */
export type WidgetCaptchaProvider = Exclude<CaptchaProvider, 'pow'>;

/** Third-party provider showing its challenge in a container on the page, as opposed to being invisible. */
export type VisibleCaptchaProvider = 'turnstile' | 'hcaptcha';

/** CAPTCHA the server asks to solve. */
export interface CaptchaDemand {
    /** CAPTCHA provider. */
    readonly provider: CaptchaProvider;
    /** Site key of the provider, if it needs one. */
    readonly siteKey?: string;
}

/** IDs of the errors the server returns for a missing or wrong CAPTCHA solution. */
export const CaptchaErrorIds: readonly string[] = ['captcha-required', 'captcha-failed'];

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
 * Return whether the given provider shows its challenge in a container on the page, as opposed to being invisible.
 */
export function isVisibleCaptcha(provider: CaptchaProvider | undefined): provider is VisibleCaptchaProvider {
    return provider === 'turnstile' || provider === 'hcaptcha';
}

/**
 * Return the CAPTCHA named in the details of the server's CAPTCHA error, or undefined if they don't name a provider.
 * The details are a JSON object with the provider ID and, if the provider needs one, the site key.
 * @param details Details of the error.
 */
export function parseCaptchaDemand(details: unknown): CaptchaDemand | undefined {
    if (typeof details === 'string') {
        try {
            const d = JSON.parse(details);
            if (typeof d?.provider === 'string' && d.provider) {
                return {provider: d.provider, siteKey: typeof d.siteKey === 'string' ? d.siteKey : undefined};
            }
        } catch {
            // Malformed details
        }
    }
    return undefined;
}

/**
 * Scripts of the third-party providers. They're only loaded when a challenge is to be solved, so merely viewing a page
 * contacts no third party.
 */
export class CaptchaScripts {

    /** URLs of the providers' scripts. */
    static readonly Urls: Record<WidgetCaptchaProvider, (siteKey: string) => string> = {
        turnstile: () => 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        // Keep hCaptcha from also installing itself as window.grecaptcha, which would clash with reCAPTCHA's global
        hcaptcha:  () => 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
        recaptcha3: siteKey => `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`,
    };

    /** Scripts loaded or being loaded, by URL. */
    private static readonly scripts = new Map<string, Promise<void>>();

    /**
     * Load the script from the given URL, unless it's loaded already. A failed load can be retried.
     */
    static load(url: string): Promise<void> {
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
     * Load the script of the given visible provider and return its global.
     */
    static async renderingApi(provider: VisibleCaptchaProvider, siteKey: string): Promise<RenderingCaptchaApi> {
        await this.load(this.Urls[provider](siteKey));
        return (window as any)[provider] as RenderingCaptchaApi;
    }

    /**
     * Load the reCAPTCHA v3 script and obtain a token for the given action.
     */
    static async recaptchaToken(siteKey: string, action: string): Promise<string> {
        await this.load(this.Urls.recaptcha3(siteKey));
        const api = (window as any).grecaptcha as RecaptchaApi;
        await new Promise<void>(resolve => api.ready(resolve));
        return api.execute(siteKey, {action});
    }
}

/**
 * Solver of proof-of-work challenges. It runs in a Web Worker, so that the page stays responsive and the solving isn't
 * throttled in a background tab, and falls back to the main thread, in small chunks, wherever a worker can't be
 * started, for instance when the page's Content Security Policy doesn't allow workers from blob: URLs. It doesn't need
 * crypto.subtle, so it works on plain-HTTP pages, too.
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
