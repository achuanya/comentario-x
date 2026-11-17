import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Observable, of } from 'rxjs';
import { CaptchaComponent, CaptchaNotSolvedError } from './captcha.component';
import { mockProvider, provideMockConfigService } from '../../../_testing/_mocks';
import { ApiGeneralService, CaptchaChallenge, CaptchaInfo } from '../../../../generated-api';
import { ConfigService } from '../../../_services/config.service';
import { CaptchaUtils } from '../../../_utils/captcha';
import { NoticeService } from '../../../_services/notice.service';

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

    const create = async (info: CaptchaInfo | undefined, action: 'signup' | 'passwordReset' = 'signup') => {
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
        expect(request).toHaveBeenCalledWith(undefined);
        expect(fixture.nativeElement.innerHTML).not.toContain('captcha-widget');
    });

    it('runs the request without a solution when the action isn\'t protected', async () => {
        await create({provider: 'pow', actions: ['passwordReset']}, 'signup');
        const request = vi.fn(() => Promise.resolve('ok'));
        await component.run(request);
        expect(request).toHaveBeenCalledWith(undefined);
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

    describe('with a visible challenge', () => {

        let callbacks: Record<string, (...args: any[]) => any>;
        let turnstile: {render: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>};

        beforeEach(async () => {
            vi.spyOn(CaptchaUtils, 'loadScript').mockResolvedValue();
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
            expect(request).toHaveBeenCalledWith('tok');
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
