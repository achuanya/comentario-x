import { createHash } from 'crypto';
import { PowChallenge, PowSolver, powSolveRange } from './captcha';
import { ApiService } from './api';
import { HttpClientError } from './http-client';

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

describe('ApiService CAPTCHA handling', () => {

    const domainId = '00000000-0000-0000-0000-000000000001';
    const captchaError = (id: string) => new HttpClientError(403, 'Forbidden', JSON.stringify({id}));

    /** Create an API service whose HTTP client is mocked: puts are answered with the given results in turn. */
    const setup = (putResults: any[]) => {
        const api = new ApiService('http://localhost/api');
        const onError = jest.fn();
        api.onError = onError;
        const http = (api as any).httpClient;
        const puts: any[] = [];
        const put = jest.spyOn(http, 'put').mockImplementation((_path, _body, headers) => {
            puts.push(headers);
            const r = putResults.shift();
            if (r instanceof HttpClientError) {
                // Mimic the HTTP client, which reports the error before rejecting
                (http as any).onError(r);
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

    it('reports other errors without retrying', async () => {
        const {api, onError, puts} = setup([captchaError('not-found')]);
        await expect(api.commentNew(domainId, '/', true, undefined, undefined, 'Hi')).rejects.toBeInstanceOf(HttpClientError);
        expect(puts.length).toBe(1);
        expect(onError).toHaveBeenCalledTimes(1);
    });
});
