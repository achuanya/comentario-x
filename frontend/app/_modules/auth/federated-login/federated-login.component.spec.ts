import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { FederatedLoginComponent, POPUP_LOGIN_TIMEOUT_MS } from './federated-login.component';
import { provideMockApiGeneralService, provideMockAuthService, provideMockConfigService, provideMockConfiguration, provideMockNoticeService } from '../../../_testing/_mocks';
import { ApiGeneralService } from '../../../../generated-api';
import { AuthService } from '../../../_services/auth.service';
import { NoticeService } from '../../../_services/notice.service';
import { Paths } from '../../../_utils/consts';

describe('FederatedLoginComponent', () => {

    let component: FederatedLoginComponent;
    let fixture: ComponentFixture<FederatedLoginComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [FederatedLoginComponent],
            providers: [
                provideMockConfiguration(),
                provideMockApiGeneralService(),
                provideMockNoticeService(),
                provideMockAuthService(),
                provideMockConfigService(),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(FederatedLoginComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    describe('loginWith()', () => {

        let api: ApiGeneralService;
        let authSvc: AuthService;
        let noticeSvc: NoticeService;
        let navigate: ReturnType<typeof vi.spyOn>;
        let popup: {closed: boolean} | null;
        let open: ReturnType<typeof vi.spyOn>;

        beforeEach(() => {
            vi.useFakeTimers();
            api       = TestBed.inject(ApiGeneralService);
            authSvc   = TestBed.inject(AuthService);
            noticeSvc = TestBed.inject(NoticeService);
            vi.mocked(api.authLoginTokenNew).mockReturnValue(of({token: 'tk'}) as any);
            vi.spyOn(authSvc, 'loginViaToken');
            navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
            popup = {closed: false};
            open = vi.spyOn(window, 'open').mockImplementation(() => popup as Window | null);
        });

        afterEach(() => {
            vi.useRealTimers();
            vi.restoreAllMocks();
        });

        it('logs in with the token once the popup is closed, then navigates to the Dashboard', async () => {
            const p = component.loginWith('github');
            await vi.advanceTimersByTimeAsync(0);
            expect(open).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/oauth\/github\?token=tk$/), '_blank', expect.any(String));
            expect(component.loggingIn()).toBe(true);

            // The popup stays open for a while
            await vi.advanceTimersByTimeAsync(5000);
            expect(authSvc.loginViaToken).not.toHaveBeenCalled();

            // Once it's closed, the token is redeemed
            popup!.closed = true;
            await vi.advanceTimersByTimeAsync(500);
            await p;
            expect(authSvc.loginViaToken).toHaveBeenCalledExactlyOnceWith('tk', true);
            expect(navigate).toHaveBeenCalledExactlyOnceWith(Paths.manage.dashboard);
            expect(component.loggingIn()).toBe(false);
            expect(noticeSvc.error).not.toHaveBeenCalled();
        });

        it('reports a popup that failed to open', async () => {
            popup = null;
            await component.loginWith('github');
            expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith('oauth-popup-failed');
            expect(authSvc.loginViaToken).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
            expect(component.loggingIn()).toBe(false);
        });

        it('reports a failure to get a login token', async () => {
            vi.mocked(api.authLoginTokenNew).mockReturnValue(throwError(() => 'ouch') as any);
            await component.loginWith('github');
            expect(open).not.toHaveBeenCalled();
            expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith({messageId: 'oauth-login-failed', error: 'ouch'});
            expect(component.loggingIn()).toBe(false);
        });

        it('reports a failed token login', async () => {
            vi.mocked(authSvc.loginViaToken).mockReturnValue(throwError(() => 'denied'));
            const p = component.loginWith('github');
            popup!.closed = true;
            await vi.advanceTimersByTimeAsync(500);
            await p;
            expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith({messageId: 'oauth-login-failed', error: 'denied'});
            expect(navigate).not.toHaveBeenCalled();
        });

        it('gives up when the login takes too long', async () => {
            const p = component.loginWith('github');
            await vi.advanceTimersByTimeAsync(POPUP_LOGIN_TIMEOUT_MS);
            await p;
            expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({messageId: 'oauth-login-failed'}));
            expect(authSvc.loginViaToken).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
            expect(component.loggingIn()).toBe(false);
        });

        it('gives up silently when the user leaves the page', async () => {
            const p = component.loginWith('github');
            await vi.advanceTimersByTimeAsync(500);
            fixture.destroy();
            await p;

            // A popup closed after that changes nothing
            popup!.closed = true;
            await vi.advanceTimersByTimeAsync(POPUP_LOGIN_TIMEOUT_MS);
            expect(noticeSvc.error).not.toHaveBeenCalled();
            expect(authSvc.loginViaToken).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
        });
    });
});
