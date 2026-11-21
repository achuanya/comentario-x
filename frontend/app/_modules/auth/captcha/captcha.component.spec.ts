import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import { Observable, of } from 'rxjs';
import { CaptchaComponent, CaptchaNotSolvedError } from './captcha.component';
import { mockProvider, provideMockConfigService } from '../../../_testing/_mocks';
import { ApiGeneralService, CaptchaChallenge, CaptchaInfo } from '../../../../generated-api';
import { ConfigService } from '../../../_services/config.service';
import { CaptchaScripts } from '../../../../../shared/captcha';
import { NoticeService } from '../../../_services/notice.service';
import { HTTP_ERROR_IGNORED_IDS } from '../../../_services/http-error-handler.interceptor';

/** Return an error the server responds with when it asks for a CAPTCHA solution. */
const captchaError = (id: string, details: unknown) =>
    new HttpErrorResponse({status: 403, error: {id, details: typeof details === 'string' ? details : JSON.stringify(details)}});

/** Return the hex-encoded SHA-256 hash of the given string. */
const sha256 = async (s: string) =>
    Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');

describe('CaptchaComponent', () => {

    let fixture: ComponentFixture<CaptchaComponent>;
    let component: CaptchaComponent;
    const captcha = signal<CaptchaInfo | undefined>(undefined);
    const authCaptchaChallenge = vi.fn();

    const create = async (info: CaptchaInfo | undefined, action: 'signup' | 'passwordReset' | 'login' = 'signup') => {
        captcha.set(info);
        await TestBed.configureTestingModule({
            imports: [CaptchaComponent],
            providers: [
                provideMockConfigService(),
                mockProvider(ApiGeneralService, {authCaptchaChallenge}),
            ],
        })
            .compileComponents();
        (TestBed.inject(ConfigService) as any).captcha = captcha;
        fixture = TestBed.createComponent(CaptchaComponent);
        fixture.componentRef.setInput('action', action);
        component = fixture.componentInstance;
        fixture.detectChanges();
        await fixture.whenStable();
    };

    afterEach(() => {
        vi.restoreAllMocks();
        authCaptchaChallenge.mockReset();
        delete (window as any).turnstile;
    });

    it('runs the request without a solution when no CAPTCHA is required', async () => {
        await create(undefined);
        const request = vi.fn(() => of('ok'));
        expect(await component.run(request)).toBe('ok');
        expect(request).toHaveBeenCalledWith(undefined, expect.any(HttpContext));
        expect(fixture.nativeElement.innerHTML).not.toContain('captcha-widget');
    });

    it('runs the request without a solution when the action isn\'t protected', async () => {
        await create({provider: 'pow', actions: ['passwordReset']}, 'signup');
        const request = vi.fn(() => Promise.resolve('ok'));
        await component.run(request);
        expect(request).toHaveBeenCalledWith(undefined, expect.any(HttpContext));
        expect(authCaptchaChallenge).not.toHaveBeenCalled();
    });

    it('solves a proof-of-work challenge', async () => {
        const salt = 'abc?action=signup&d=&expires=1&';
        const ch: CaptchaChallenge = {algorithm: 'SHA-256', challenge: await sha256(salt + 42), maxNumber: 100, salt, signature: 'sig'};
        authCaptchaChallenge.mockReturnValue(of(ch));
        await create({provider: 'pow', actions: ['signup']});
        const request = vi.fn<(captcha: string | undefined) => Observable<string>>(() => of('ok'));
        await component.run(request);
        expect(authCaptchaChallenge).toHaveBeenCalledWith('signup');
        expect(JSON.parse(atob(request.mock.calls[0][0]!))).toEqual({...ch, number: 42, maxNumber: undefined});
    });

    it('reports a challenge it fails to solve', async () => {
        // No number up to maxNumber solves this one
        authCaptchaChallenge.mockReturnValue(of({algorithm: 'SHA-256', challenge: '00'.repeat(32), maxNumber: 10, salt: 'x&', signature: 'sig'}));
        await create({provider: 'pow', actions: ['signup']});
        const error = vi.spyOn(TestBed.inject(NoticeService), 'error').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const request = vi.fn();
        await expect(component.run(request)).rejects.toBeInstanceOf(CaptchaNotSolvedError);
        expect(request).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(expect.objectContaining({messageId: 'captcha-failed'}));
    });

    describe('when the server asks for a solution', () => {

        it('leaves the CAPTCHA errors of a request without a solution to the component', async () => {
            await create(undefined, 'login');
            const request = vi.fn<(c: string | undefined, ctx?: HttpContext) => Observable<string>>(() => of('ok'));
            await component.run(request);
            expect(request.mock.calls[0][1]!.get(HTTP_ERROR_IGNORED_IDS)).toEqual(['captcha-required', 'captcha-failed']);
        });

        it('solves a proof-of-work challenge and retries', async () => {
            const salt = 'abc?action=login&d=&expires=1&';
            const ch: CaptchaChallenge = {algorithm: 'SHA-256', challenge: await sha256(salt + 7), maxNumber: 100, salt, signature: 'sig'};
            authCaptchaChallenge.mockReturnValue(of(ch));
            await create(undefined, 'login');
            const request = vi.fn<(c: string | undefined, ctx?: HttpContext) => Promise<string>>(c =>
                c ? Promise.resolve('ok') : Promise.reject(captchaError('captcha-required', {provider: 'pow'})));
            expect(await component.run(request)).toBe('ok');
            expect(authCaptchaChallenge).toHaveBeenCalledWith('login');
            expect(request).toHaveBeenCalledTimes(2);
            expect(JSON.parse(atob(request.mock.calls[1][0]!)).number).toBe(7);
            // The retry reports its errors as usual
            expect(request.mock.calls[1][1]).toBeUndefined();

            // The next submission solves upfront
            await component.run(request);
            expect(request).toHaveBeenCalledTimes(3);
            expect(request.mock.calls[2][0]).toBeTruthy();
        });

        it('renders a visible challenge with the site key from the error', async () => {
            vi.spyOn(CaptchaScripts, 'load').mockResolvedValue();
            const render = vi.fn(() => 'w1');
            (window as any).turnstile = {render, reset: vi.fn(), remove: vi.fn()};
            await create(undefined, 'login');
            const request = vi.fn(() => Promise.reject(captchaError('captcha-required', {provider: 'turnstile', siteKey: 'site'})));
            await expect(component.run(request)).rejects.toBeInstanceOf(CaptchaNotSolvedError);
            expect(request).toHaveBeenCalledTimes(1);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(render).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({sitekey: 'site', action: 'login'}));
            expect(fixture.nativeElement.querySelector('#captcha-incomplete')).toBeTruthy();
        });

        it('passes on other errors', async () => {
            await create(undefined, 'login');
            const err = new HttpErrorResponse({status: 401, error: {id: 'invalid-credentials'}});
            await expect(component.run(() => Promise.reject(err))).rejects.toBe(err);
        });

        it('passes on a CAPTCHA error without usable details', async () => {
            await create(undefined, 'login');
            const err = captchaError('captcha-required', 'pow');
            await expect(component.run(() => Promise.reject(err))).rejects.toBe(err);
        });

        it('retries once a request whose solution is refused', async () => {
            authCaptchaChallenge.mockReturnValue(of({algorithm: 'SHA-256', challenge: await sha256('s&1'), maxNumber: 5, salt: 's&', signature: 'sig'}));
            await create({provider: 'pow', actions: ['signup']});
            const err = captchaError('captcha-failed', {provider: 'pow'});
            const request = vi.fn<(c: string | undefined, ctx?: HttpContext) => Promise<string>>(() => Promise.reject(err));
            await expect(component.run(request)).rejects.toBe(err);
            expect(request).toHaveBeenCalledTimes(2);
            expect(authCaptchaChallenge).toHaveBeenCalledTimes(2);
            // The first attempt leaves its CAPTCHA error to the component, the retry reports it
            expect(request.mock.calls[0][1]!.get(HTTP_ERROR_IGNORED_IDS)).toEqual(['captcha-required', 'captcha-failed']);
            expect(request.mock.calls[1][1]).toBeUndefined();
        });

        it('reports a CAPTCHA error it has nothing to solve for', async () => {
            await create(undefined, 'login');
            const error = vi.spyOn(TestBed.inject(NoticeService), 'error').mockImplementation(() => undefined);
            const err = captchaError('captcha-required', 'pow');
            const request = vi.fn(() => Promise.reject(err));
            await expect(component.run(request)).rejects.toBe(err);
            expect(request).toHaveBeenCalledTimes(1);
            expect(error).toHaveBeenCalledWith(expect.objectContaining({messageId: 'captcha-required', errorCode: 403}));
        });
    });

    describe('with a visible challenge', () => {

        let callbacks: Record<string, (...args: any[]) => any>;
        let turnstile: {render: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>};

        beforeEach(async () => {
            vi.spyOn(CaptchaScripts, 'load').mockResolvedValue();
            turnstile = {
                render: vi.fn((_el: HTMLElement, opts: any) => {
                    callbacks = opts;
                    return 'w1';
                }),
                reset:  vi.fn(),
                remove: vi.fn(),
            };
            (window as any).turnstile = turnstile;
            await create({provider: 'turnstile', siteKey: 'site', actions: ['signup']});
        });

        it('renders the challenge with the site key and the action', () => {
            expect(turnstile.render).toHaveBeenCalledTimes(1);
            expect(turnstile.render.mock.calls[0][0].id).toBe('captcha-widget');
            expect(callbacks).toMatchObject({sitekey: 'site', action: 'signup'});
        });

        it('refuses to submit before the challenge is solved', async () => {
            const request = vi.fn();
            await expect(component.run(request)).rejects.toBeInstanceOf(CaptchaNotSolvedError);
            expect(request).not.toHaveBeenCalled();
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('#captcha-incomplete')).toBeTruthy();
        });

        it('submits the solution and resets the challenge afterwards', async () => {
            callbacks['callback']('tok');
            const request = vi.fn<(captcha: string | undefined) => Observable<string>>(() => of('ok'));
            await component.run(request);
            expect(request).toHaveBeenCalledWith('tok', expect.any(HttpContext));
            expect(turnstile.reset).toHaveBeenCalledWith('w1');

            // The solution is spent
            await expect(component.run(request)).rejects.toBeInstanceOf(CaptchaNotSolvedError);
        });

        it('resets the challenge after a failed request, too', async () => {
            callbacks['callback']('tok');
            await expect(component.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
            expect(turnstile.reset).toHaveBeenCalledWith('w1');
        });

        it('forgets an expired solution', async () => {
            callbacks['callback']('tok');
            callbacks['expired-callback']();
            await expect(component.run(vi.fn())).rejects.toBeInstanceOf(CaptchaNotSolvedError);
        });

        it('removes the challenge on destroy', () => {
            fixture.destroy();
            expect(turnstile.remove).toHaveBeenCalledWith('w1');
        });
    });
});
