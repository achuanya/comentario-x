/*
 * CAPTCHA plumbing shared by the embedded comments and the Administration UI: the providers' scripts and globals, the
 * proof-of-work solver, and the parsing of the server's demand for a solution. It's framework-free, and knows nothing
 * of either side's HTTP client.
 */

import { powEncodeSolution, PowChallenge, powSolveInChunks, powSolveRange } from './pow';

/** CAPTCHA provider: the built-in proof of work, or a third-party service. */
export type CaptchaProvider = 'pow' | 'turnstile' | 'hcaptcha' | 'recaptcha2' | 'recaptcha3';

/** Third-party CAPTCHA provider, which renders its own challenge. */
export type WidgetCaptchaProvider = Exclude<CaptchaProvider, 'pow'>;

/** Third-party provider showing its challenge in a container on the page, as opposed to being invisible. */
export type VisibleCaptchaProvider = 'turnstile' | 'hcaptcha' | 'recaptcha2';

/** CAPTCHA the server asks to solve. */
export interface CaptchaDemand {
    /** CAPTCHA provider. */
    readonly provider: CaptchaProvider;
    /** Site key of the provider, if it needs one. */
    readonly siteKey?: string;
}

/** IDs of the errors the server returns for a missing or wrong CAPTCHA solution. */
export const CaptchaErrorIds: readonly string[] = ['captcha-required', 'captcha-failed'];

/** Turnstile and hCaptcha globals, the parts of them in use, and what CaptchaScripts makes of reCAPTCHA v2's. */
export interface RenderingCaptchaApi {
    render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
    reset(widgetId?: string): void;
    remove(widgetId: string): void;
}

/** reCAPTCHA v2 global, the parts of it in use. Unlike Turnstile and hCaptcha, it numbers its widgets and can't remove one. */
export interface RecaptchaV2Api {
    ready(cb: () => void): void;
    render(container: HTMLElement, options: Record<string, unknown>): number;
    reset(widgetId?: number): void;
}

/** reCAPTCHA v3 global, the parts of it in use. */
export interface RecaptchaV3Api {
    ready(cb: () => void): void;
    execute(siteKey: string, options: {action: string}): Promise<string>;
}

/**
 * Return whether the given provider shows its challenge in a container on the page, as opposed to being invisible.
 */
export function isVisibleCaptcha(provider: CaptchaProvider | undefined): provider is VisibleCaptchaProvider {
    return provider === 'turnstile' || provider === 'hcaptcha' || provider === 'recaptcha2';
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
 * Request of an action that may require solving a CAPTCHA challenge, as run by runWithCaptcha().
 * @param T Type of the request's result.
 * @param D Type of the CAPTCHA the server asks to solve.
 */
export interface CaptchaRequest<T, D extends CaptchaDemand = CaptchaDemand> {
    /** Whether the action is known to require a solution, which is then obtained before the request is first run. */
    readonly listed: boolean;
    /**
     * Obtain a solution, or undefined if there's nothing to solve.
     * @param demand CAPTCHA the server has asked to solve, if it named one, which takes precedence over the one in
     * effect.
     */
    solve(demand?: D): Promise<string | undefined>;
    /**
     * Run the request.
     * @param solution Solution to send along, if any.
     * @param holdBack Whether a CAPTCHA error of the request must be held back, rather than reported to the user: it
     * gets handled by runWithCaptcha(), which reports it with report() if it doesn't retry.
     */
    run(solution: string | undefined, holdBack: boolean): Promise<T>;
    /** Return whether the given error is one the server returns for a missing or wrong CAPTCHA solution. */
    isCaptchaError(err: unknown): boolean;
    /** Return the CAPTCHA the server asks to solve in the given CAPTCHA error, or undefined if it names none. */
    demandOf(err: unknown): D | undefined;
    /** Report a held-back CAPTCHA error that isn't retried. */
    report(err: unknown): void;
}

/**
 * Run a request of an action that may require solving a CAPTCHA challenge. If the action is known to require one, a
 * solution is obtained upfront. If the server asks for a solution, or refuses the one sent, a challenge of the provider
 * the server names is solved, and the request is run once more, now reporting its errors as usual. If there's nothing
 * to solve, the CAPTCHA error is reported and thrown.
 * @param rq The request.
 */
export async function runWithCaptcha<T, D extends CaptchaDemand = CaptchaDemand>(rq: CaptchaRequest<T, D>): Promise<T> {
    // Solve a challenge upfront if the action is known to require one
    const solution = rq.listed ? await rq.solve() : undefined;

    // Run the request, holding back a CAPTCHA error: the request gets another chance below
    let err: unknown;
    try {
        return await rq.run(solution, true);
    } catch (e) {
        if (!rq.isCaptchaError(e)) {
            throw e;
        }
        err = e;
    }

    // The server wants a (new) solution: solve a challenge and retry once
    const retry = await rq.solve(rq.demandOf(err));
    if (retry === undefined) {
        rq.report(err);
        throw err;
    }
    return rq.run(retry, false);
}

/**
 * Scripts of the third-party providers. They're only loaded when a challenge is to be solved, so merely viewing a page
 * contacts no third party.
 */
export class CaptchaScripts {

    /**
     * URLs of the providers' scripts. Both reCAPTCHA versions install themselves as window.grecaptcha, which is fine as
     * long as a page uses only one of them: a domain, or the instance, has a single CAPTCHA provider.
     */
    static readonly Urls: Record<WidgetCaptchaProvider, (siteKey: string) => string> = {
        turnstile:  () => 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
        // Keep hCaptcha from also installing itself as window.grecaptcha, which would clash with reCAPTCHA's global
        hcaptcha:   () => 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off',
        recaptcha2: () => 'https://www.google.com/recaptcha/api.js?render=explicit',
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
        if (provider === 'recaptcha2') {
            const api = (window as any).grecaptcha as RecaptchaV2Api;
            // The script loads the rest of the API by itself, so it isn't complete until ready
            await new Promise<void>(resolve => api.ready(resolve));
            return this.recaptchaV2Adapter(api);
        }
        return (window as any)[provider] as RenderingCaptchaApi;
    }

    /**
     * Wrap the reCAPTCHA v2 global in a RenderingCaptchaApi. Widget IDs, numbers there, become strings; as reCAPTCHA
     * can't remove a widget, removing one resets it and empties its container.
     */
    private static recaptchaV2Adapter(api: RecaptchaV2Api): RenderingCaptchaApi {
        const containers = new Map<string, HTMLElement>();
        return {
            render: (container, options) => {
                const id = String(api.render(container, options));
                containers.set(id, container);
                return id;
            },
            reset: widgetId => api.reset(widgetId === undefined ? undefined : Number(widgetId)),
            remove: widgetId => {
                const container = containers.get(widgetId);
                containers.delete(widgetId);
                try {
                    api.reset(Number(widgetId));
                } finally {
                    container?.replaceChildren();
                }
            },
        };
    }

    /**
     * Load the reCAPTCHA v3 script and obtain a token for the given action.
     */
    static async recaptcha3Token(siteKey: string, action: string): Promise<string> {
        await this.load(this.Urls.recaptcha3(siteKey));
        const api = (window as any).grecaptcha as RecaptchaV3Api;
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
