import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import { httpErrorHandlerInterceptor } from './http-error-handler.interceptor';
import { NoticeService } from './notice.service';
import { PrincipalService } from './principal.service';
import { AuthService } from './auth.service';
import { mockProvider, provideMockAuthService } from '../_testing/_mocks';
import { NoticeInit } from '../_models/notice';

describe('httpErrorHandlerInterceptor', () => {

    let noticeSvc: NoticeService;
    let authSvc: AuthService;
    let router: Router;
    const principal = signal<any>(undefined);

    beforeEach(() => {
        principal.set(undefined);
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([httpErrorHandlerInterceptor])),
                provideHttpClientTesting(),
                provideRouter([{path: '**', children: []}]),
                provideMockAuthService(),
                mockProvider(NoticeService, {modal: signal([])}),
                mockProvider(PrincipalService, {principal}),
            ],
        });
        noticeSvc = TestBed.inject(NoticeService);
        authSvc   = TestBed.inject(AuthService);
        router    = TestBed.inject(Router);
    });

    /** Navigate to the given URL, then make a request the backend answers with 401. */
    const fail401 = async (url: string) => {
        await router.navigateByUrl(url);
        const req = firstValueFrom(TestBed.inject(HttpClient).get('/api/x')).catch(() => undefined);
        TestBed.inject(HttpTestingController).expectOne('/api/x').flush({}, {status: 401, statusText: 'Unauthorized'});
        await req;
    };

    /** Click the only action of the given notice. */
    const clickAction = (n: NoticeInit) => n.actions![0].callback!();

    it('asks a user who isn\'t logged in to log in, coming back afterwards', async () => {
        await fail401('/manage/domains?x=1');
        expect(noticeSvc.info).toHaveBeenCalledOnce();

        clickAction(vi.mocked(noticeSvc.info).mock.calls[0][0] as NoticeInit);
        expect(authSvc.afterLoginRedirectUrl).toBe('/manage/domains?x=1');
    });

    it('says nothing on an authentication page', async () => {
        await fail401('/auth/login');
        await fail401('/auth/signup?x=1');
        expect(noticeSvc.info).not.toHaveBeenCalled();
    });

    it('keeps the return route when the user goes to log in from an authentication page', async () => {
        authSvc.afterLoginRedirectUrl = '/manage/users';
        // A user signed out while on the signup page gets the modal, whose Log in goes through the same route
        principal.set({id: 'u1'});
        await fail401('/auth/signup');
        expect(noticeSvc.raise).toHaveBeenCalledOnce();

        clickAction(vi.mocked(noticeSvc.raise).mock.calls[0][0]);
        expect(authSvc.afterLoginRedirectUrl).toBe('/manage/users');
    });
});
