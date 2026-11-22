import { createHash } from 'crypto';
import { PowSolver, WidgetCaptcha } from './captcha';
import { CaptchaDemand, CaptchaScripts, runWithCaptcha } from '../../shared/captcha';
import { PowChallenge, powSolveRange } from '../../shared/pow';
import { ApiService } from './api';
import { HttpClient, HttpClientError } from './http-client';

/** Return the hex-encoded SHA-256 hash of the given string, computed by Node. */
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Return a challenge whose secret number is the given one. */
const challengeFor = (n: number, maxNumber: number, salt = 'a1b2c3?action=signup&d=x&expires=1'): PowChallenge => ({
    algorithm: 'SHA-256',
    challenge: sha256(salt + n),
    maxNumber,
    salt,
    signature: 'sig',
});

describe('powSolveRange', () => {

    // Messages around the 55- and 64-byte padding boundaries exercise the one- and two-block cases
    ['', 'abc', 'x'.repeat(54), 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(63), 'x'.repeat(64), 'x'.repeat(130)]
        .forEach(salt =>
            [0, 7, 1234].forEach(n =>
                it(`finds ${n} for a salt of length ${salt.length}`, () =>
                    expect(powSolveRange(sha256(salt + n), salt, 0, 2000)).toBe(n))));

    it('returns -1 when the number is out of range', () =>
        expect(powSolveRange(sha256('salt' + 500), 'salt', 0, 499)).toBe(-1));

    it('searches from the given start', () =>
        expect(powSolveRange(sha256('salt' + 500), 'salt', 500, 500)).toBe(500));
});

describe('PowSolver', () => {

    it('solves a challenge and encodes the solution', async () => {
        const ch = challengeFor(4321, 5000);
        const sol = JSON.parse(atob(await PowSolver.solve(ch, false)));
        expect(sol).toEqual({algorithm: 'SHA-256', challenge: ch.challenge, number: 4321, salt: ch.salt, signature: 'sig'});
    });

    it('solves a challenge whose number is the maximum one', async () => {
        const ch = challengeFor(PowSolver.ChunkSize * 2, PowSolver.ChunkSize * 2);
        expect(JSON.parse(atob(await PowSolver.solve(ch))).number).toBe(PowSolver.ChunkSize * 2);
    });

    it('rejects an unsupported algorithm', async () =>
        await expect(PowSolver.solve({...challengeFor(1, 10), algorithm: 'SHA-1'})).rejects.toThrow('Unsupported'));

    it('fails on an unsolvable challenge', async () =>
        await expect(PowSolver.solve({...challengeFor(20, 10)}, false)).rejects.toThrow('Failed to solve'));
});

describe('runWithCaptcha', () => {

    const captchaErr = new Error('captcha');
    const setup = (results: unknown[], listed: boolean, solutions: (string | undefined)[]) => {
        return {
            listed,
            solve: jest.fn<Promise<string | undefined>, [CaptchaDemand?]>(() => Promise.resolve(solutions.shift())),
            run: jest.fn<Promise<unknown>, [string | undefined, boolean]>(() => {
                const r = results.shift();
                return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
            }),
            isCaptchaError: (e: unknown) => e === captchaErr,
            demandOf: jest.fn<CaptchaDemand | undefined, [unknown]>(() => ({provider: 'pow'})),
            report: jest.fn(),
        };
    };

    it('runs once without a solution when not listed', async () => {
        const rq = setup(['ok'], false, []);
        await expect(runWithCaptcha(rq)).resolves.toBe('ok');
        expect(rq.solve).not.toHaveBeenCalled();
        expect(rq.run.mock.calls).toEqual([[undefined, true]]);
    });

    it('solves upfront when listed', async () => {
        const rq = setup(['ok'], true, ['s1']);
        await expect(runWithCaptcha(rq)).resolves.toBe('ok');
        expect(rq.solve).toHaveBeenCalledWith();
        expect(rq.run.mock.calls).toEqual([['s1', true]]);
    });

    it('solves the demanded CAPTCHA and retries once, reporting the retry\'s errors', async () => {
        const rq = setup([captchaErr, captchaErr], true, ['s1', 's2']);
        await expect(runWithCaptcha(rq)).rejects.toBe(captchaErr);
        expect(rq.solve).toHaveBeenLastCalledWith({provider: 'pow'});
        expect(rq.run.mock.calls).toEqual([['s1', true], ['s2', false]]);
        expect(rq.report).not.toHaveBeenCalled();
    });

    it('passes on other errors without retrying', async () => {
        const err = new Error('other');
        const rq = setup([err], false, []);
        await expect(runWithCaptcha(rq)).rejects.toBe(err);
        expect(rq.run).toHaveBeenCalledTimes(1);
        expect(rq.solve).not.toHaveBeenCalled();
    });

    it('reports and throws a CAPTCHA error with nothing to solve', async () => {
        const rq = setup([captchaErr], false, [undefined]);
        rq.demandOf.mockReturnValue(undefined);
        await expect(runWithCaptcha(rq)).rejects.toBe(captchaErr);
        expect(rq.solve).toHaveBeenCalledWith(undefined);
        expect(rq.run).toHaveBeenCalledTimes(1);
        expect(rq.report).toHaveBeenCalledWith(captchaErr);
    });
});

describe('ApiService CAPTCHA handling', () => {

    const domainId = '00000000-0000-0000-0000-000000000001';
    const captchaError = (id: string) => new HttpClientError(403, 'Forbidden', JSON.stringify({id}));

    /** Create an API service whose HTTP client is mocked: puts are answered with the given results in turn. */
    const setup = (putResults: any[]) => {
        const api = new ApiService('http://localhost/api');
        const onError = jest.fn();
        api.onError = onError;
        const http: HttpClient = (api as any).httpClient;
        const puts: any[] = [];
        const put = jest.spyOn(http, 'put').mockImplementation((_path, _body, options) => {
            puts.push(options?.headers ?? {});
            const r = putResults.shift();
            if (r instanceof HttpClientError) {
                // Mimic the HTTP client, which reports the error before rejecting
                (http as any).reportError(r, options);
                return Promise.reject(r);
            }
            return Promise.resolve(r);
        });
        const get = jest.spyOn(http, 'get').mockResolvedValue(challengeFor(3, 10));
        return {api, onError, puts, put, get};
    };

    it('recognises CAPTCHA errors', () => {
        expect(ApiService.isCaptchaError(captchaError('captcha-required'))).toBe(true);
        expect(ApiService.isCaptchaError(captchaError('captcha-failed'))).toBe(true);
        expect(ApiService.isCaptchaError(captchaError('not-found'))).toBe(false);
        expect(ApiService.isCaptchaError(new HttpClientError(500, 'Error', 'not JSON'))).toBe(false);
        expect(ApiService.isCaptchaError(new Error('captcha-required'))).toBe(false);
    });

    it('sends no solution for an action not known to require one', async () => {
        const {api, puts, get} = setup([{comment: {}, commenter: {}}]);
        await api.commentNew(domainId, '/', true, undefined, undefined, 'Hi');
        expect(get).not.toHaveBeenCalled();
        expect(puts[0]['X-Comentario-Captcha']).toBeUndefined();
    });

    it('solves upfront for an action known to require a solution', async () => {
        const {api, puts, get} = setup([{comment: {}, commenter: {}}]);
        api.captcha = {provider: 'pow', actions: ['unregisteredComment']};
        await api.commentNew(domainId, '/', true, undefined, undefined, 'Hi');
        expect(get).toHaveBeenCalledWith(`embed/captcha/challenge?domain=${domainId}&action=unregisteredComment`);
        expect(JSON.parse(atob(puts[0]['X-Comentario-Captcha'])).number).toBe(3);
    });

    it('never solves for an authenticated comment', async () => {
        const {api, get} = setup([{comment: {}, commenter: {}}]);
        api.captcha = {provider: 'pow', actions: ['unregisteredComment']};
        await api.commentNew(domainId, '/', false, undefined, undefined, 'Hi');
        expect(get).not.toHaveBeenCalled();
    });

    it('solves and retries once when the server requires a solution, without reporting the error', async () => {
        const {api, onError, puts, get} = setup([captchaError('captcha-required'), {comment: {id: 'x'}, commenter: {}}]);
        const r = await api.commentNew(domainId, '/', true, undefined, undefined, 'Hi');
        expect(r.comment.id).toBe('x');
        expect(get).toHaveBeenCalledTimes(1);
        expect(puts.length).toBe(2);
        expect(puts[1]['X-Comentario-Captcha']).toBeDefined();
        expect(onError).not.toHaveBeenCalled();
    });

    it('reports a CAPTCHA error on the retry', async () => {
        const {api, onError, puts} = setup([captchaError('captcha-required'), captchaError('captcha-failed')]);
        await expect(api.commentNew(domainId, '/', true, undefined, undefined, 'Hi')).rejects.toBeInstanceOf(HttpClientError);
        expect(puts.length).toBe(2);
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('uses the widget solver for a third-party provider', async () => {
        const {api, puts, get} = setup([{comment: {}, commenter: {}}]);
        api.captcha = {provider: 'turnstile', siteKey: 'site', actions: ['unregisteredComment']};
        const solver = jest.fn().mockResolvedValue('tok');
        api.captchaWidgetSolver = solver;
        await api.commentNew(domainId, '/', true, undefined, undefined, 'Hi');
        expect(get).not.toHaveBeenCalled();
        expect(solver).toHaveBeenCalledWith(api.captcha, 'unregisteredComment');
        expect(puts[0]['X-Comentario-Captcha']).toBe('tok');
    });

    it('fails without a widget solver for a third-party provider', async () => {
        const {api, puts} = setup([{comment: {}, commenter: {}}]);
        api.captcha = {provider: 'hcaptcha', siteKey: 'site', actions: ['unregisteredComment']};
        await expect(api.commentNew(domainId, '/', true, undefined, undefined, 'Hi')).rejects.toThrow('No solver');
        expect(puts.length).toBe(0);
    });

    it('reads the CAPTCHA the server asks for from the error details', () => {
        const err = (details: any) => new HttpClientError(403, 'Forbidden', JSON.stringify({id: 'captcha-required', details}));
        expect(ApiService.demandedCaptcha(err('{"provider":"turnstile","siteKey":"site"}'))).toEqual({provider: 'turnstile', siteKey: 'site'});
        expect(ApiService.demandedCaptcha(err('{"provider":"pow"}'))).toEqual({provider: 'pow', siteKey: undefined});
        expect(ApiService.demandedCaptcha(err('pow'))).toBeUndefined();
        expect(ApiService.demandedCaptcha(err(undefined))).toBeUndefined();
        expect(ApiService.demandedCaptcha(new HttpClientError(403, 'Forbidden', JSON.stringify({id: 'forbidden', details: '{"provider":"pow"}'})))).toBeUndefined();
    });

    it('solves the challenge the server asks for when logging in', async () => {
        const api = new ApiService('http://localhost/api');
        const onError = jest.fn();
        api.onError = onError;
        api.captcha = {provider: 'pow', actions: ['unregisteredComment']};
        const http: HttpClient = (api as any).httpClient;
        const posts: any[] = [];
        jest.spyOn(http, 'post').mockImplementation((_path, _body, options) => {
            posts.push(options?.headers ?? {});
            if (posts.length === 1) {
                const e = new HttpClientError(403, 'Forbidden', JSON.stringify({id: 'captcha-required', details: '{"provider":"turnstile","siteKey":"site"}'}));
                (http as any).reportError(e, options);
                return Promise.reject(e);
            }
            return Promise.resolve({principal: {id: 'u'}, sessionToken: 'tok'});
        });
        jest.spyOn(api as any, 'storeAuth').mockImplementation(() => undefined);
        const solver = jest.fn().mockResolvedValue('solved');
        api.captchaWidgetSolver = solver;

        await api.authLogin('a@b.c', 'pwd', domainId);
        // Login isn't listed among the protected actions, so the first attempt goes without a solution
        expect(posts[0]['X-Comentario-Captcha']).toBeUndefined();
        expect(solver).toHaveBeenCalledWith({provider: 'turnstile', siteKey: 'site'}, 'login');
        expect(posts[1]['X-Comentario-Captcha']).toBe('solved');
        expect(onError).not.toHaveBeenCalled();
    });

    describe('with overlapping requests', () => {

        /** A put the test settles by hand, reporting a failure the way the HTTP client does. */
        interface PendingPut {
            headers: any;
            resolve: (r: any) => void;
            reject: (e: HttpClientError) => void;
        }

        /** Create an API service whose puts stay pending until the test settles them. */
        const setupPending = () => {
            const api = new ApiService('http://localhost/api');
            const onError = jest.fn();
            api.onError = onError;
            const http: HttpClient = (api as any).httpClient;
            const puts: PendingPut[] = [];
            jest.spyOn(http, 'put').mockImplementation((_path, _body, options) => new Promise((resolve, reject) =>
                puts.push({
                    headers: options?.headers ?? {},
                    resolve,
                    reject: e => {
                        (http as any).reportError(e, options);
                        reject(e);
                    },
                })));
            jest.spyOn(http, 'get').mockResolvedValue(challengeFor(3, 10));
            return {api, onError, puts};
        };

        /** Wait until the given number of puts has been issued. */
        const putsIssued = async (puts: PendingPut[], n: number) => {
            for (let i = 0; i < 100 && puts.length < n; i++) {
                await new Promise(r => setTimeout(r, 0));
            }
            expect(puts.length).toBe(n);
        };

        it('keeps the CAPTCHA error of each first attempt unreported', async () => {
            const {api, onError, puts} = setupPending();
            const a = api.commentNew(domainId, '/', true, undefined, undefined, 'A');
            const b = api.commentNew(domainId, '/', true, undefined, undefined, 'B');
            await putsIssued(puts, 2);

            // A's server asks for a solution, and A retries and succeeds, all while B's first attempt is under way
            puts[0].reject(captchaError('captcha-required'));
            await putsIssued(puts, 3);
            puts[2].resolve({comment: {id: 'a'}, commenter: {}});
            expect((await a).comment.id).toBe('a');

            // B's server asks for a solution only now: that goes unreported too
            puts[1].reject(captchaError('captcha-required'));
            await putsIssued(puts, 4);
            expect(puts[3].headers['X-Comentario-Captcha']).toBeDefined();
            puts[3].resolve({comment: {id: 'b'}, commenter: {}});
            expect((await b).comment.id).toBe('b');
            expect(onError).not.toHaveBeenCalled();
        });

        it('reports a CAPTCHA error of another request while a first attempt is under way', async () => {
            const {api, onError, puts} = setupPending();
            const a = api.commentNew(domainId, '/', true, undefined, undefined, 'A');
            const other = api.commentNew(domainId, '/', false, undefined, undefined, 'Other');
            await putsIssued(puts, 2);

            // The other request isn't run to be retried, so its CAPTCHA error is reported
            const err = captchaError('captcha-failed');
            puts[1].reject(err);
            await expect(other).rejects.toBe(err);
            expect(onError).toHaveBeenCalledTimes(1);
            expect(onError).toHaveBeenCalledWith(err);

            puts[0].resolve({comment: {id: 'a'}, commenter: {}});
            await a;
        });
    });

    it('reports other errors without retrying', async () => {
        const {api, onError, puts} = setup([captchaError('not-found')]);
        await expect(api.commentNew(domainId, '/', true, undefined, undefined, 'Hi')).rejects.toBeInstanceOf(HttpClientError);
        expect(puts.length).toBe(1);
        expect(onError).toHaveBeenCalledTimes(1);
    });
});

describe('WidgetCaptcha', () => {

    // Make every script "load" as soon as it's added, installing the given globals
    let loaded: string[];
    beforeEach(() => {
        loaded = [];
        jest.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(el: T): T => {
            const s = el as unknown as HTMLScriptElement;
            loaded.push(s.src);
            setTimeout(() => s.onload?.(new Event('load')));
            return el;
        });
    });
    afterEach(() => {
        jest.restoreAllMocks();
        delete (window as any).turnstile;
        delete (window as any).hcaptcha;
        delete (window as any).grecaptcha;
    });

    it('tells visible providers apart', () => {
        expect(WidgetCaptcha.isVisible('turnstile')).toBe(true);
        expect(WidgetCaptcha.isVisible('hcaptcha')).toBe(true);
        expect(WidgetCaptcha.isVisible('recaptcha2')).toBe(true);
        expect(WidgetCaptcha.isVisible('recaptcha3')).toBe(false);
        expect(WidgetCaptcha.isVisible('pow')).toBe(false);
    });

    it('loads a script once', async () => {
        await Promise.all([CaptchaScripts.load('https://x.test/a.js'), CaptchaScripts.load('https://x.test/a.js')]);
        await CaptchaScripts.load('https://x.test/a.js');
        expect(loaded).toEqual(['https://x.test/a.js']);
    });

    it('renders Turnstile with the action and resolves with the solution', async () => {
        const render = jest.fn((_el: HTMLElement, opts: any) => {
            setTimeout(() => opts.callback(`tok-${opts.action}`));
            return 'w1';
        });
        const remove = jest.fn();
        (window as any).turnstile = {render, remove};
        const container = document.createElement('div');
        const w = await WidgetCaptcha.render({provider: 'turnstile', siteKey: 'site'}, 'signup', container);
        await expect(w.token).resolves.toBe('tok-signup');
        expect(render.mock.calls[0][0]).toBe(container);
        expect(render.mock.calls[0][1]).toMatchObject({sitekey: 'site', action: 'signup'});
        w.remove();
        expect(remove).toHaveBeenCalledWith('w1');
        expect(loaded).toContain('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
    });

    it('renders hCaptcha without an action and rejects on an error', async () => {
        const render = jest.fn((_el: HTMLElement, opts: any) => {
            setTimeout(() => opts['error-callback']('network-error'));
            return 'h1';
        });
        (window as any).hcaptcha = {render, remove: jest.fn()};
        const w = await WidgetCaptcha.render({provider: 'hcaptcha', siteKey: 'site'}, 'signup', document.createElement('div'));
        await expect(w.token).rejects.toThrow('hcaptcha challenge failed: network-error');
        expect(render.mock.calls[0][1].action).toBeUndefined();
    });

    it('renders reCAPTCHA v2 once ready, without an action, and empties the container on removal', async () => {
        const calls: string[] = [];
        const render = jest.fn((el: HTMLElement, opts: any) => {
            calls.push('render');
            el.appendChild(document.createElement('iframe'));
            setTimeout(() => opts.callback('rtok'));
            return 0;
        });
        const reset = jest.fn();
        (window as any).grecaptcha = {
            ready: (cb: () => void) => setTimeout(() => {
                calls.push('ready');
                cb();
            }),
            render,
            reset,
        };
        const container = document.createElement('div');
        const w = await WidgetCaptcha.render({provider: 'recaptcha2', siteKey: 'site'}, 'signup', container);
        await expect(w.token).resolves.toBe('rtok');
        expect(calls).toEqual(['ready', 'render']);
        expect(render.mock.calls[0][0]).toBe(container);
        expect(render.mock.calls[0][1]).toMatchObject({sitekey: 'site'});
        expect(render.mock.calls[0][1].action).toBeUndefined();
        expect(loaded).toContain('https://www.google.com/recaptcha/api.js?render=explicit');
        w.remove();
        expect(reset).toHaveBeenCalledWith(0);
        expect(container.childElementCount).toBe(0);
    });

    it('requires a container for a visible provider', async () => {
        (window as any).turnstile = {render: jest.fn(), remove: jest.fn()};
        await expect(WidgetCaptcha.render({provider: 'turnstile', siteKey: 'site'}, 'signup')).rejects.toThrow('container');
    });

    it('executes reCAPTCHA v3 with the site key and the action', async () => {
        const execute = jest.fn().mockResolvedValue('rtok');
        (window as any).grecaptcha = {ready: (cb: () => void) => cb(), execute};
        const w = await WidgetCaptcha.render({provider: 'recaptcha3', siteKey: 'a b'}, 'unregisteredComment');
        await expect(w.token).resolves.toBe('rtok');
        expect(execute).toHaveBeenCalledWith('a b', {action: 'unregisteredComment'});
        expect(loaded).toContain('https://www.google.com/recaptcha/api.js?render=a%20b');
    });

    it('refuses proof of work', async () =>
        await expect(WidgetCaptcha.render({provider: 'pow'}, 'signup')).rejects.toThrow('Not a third-party'));
});
