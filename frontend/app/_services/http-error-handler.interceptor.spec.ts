import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import { HTTP_ERROR_HANDLING, HTTP_ERROR_IGNORED_IDS, httpErrorHandlerInterceptor } from './http-error-handler.interceptor';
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
    const modal = signal<NoticeInit[]>([]);

    beforeEach(() => {
        principal.set(undefined);
        modal.set([]);
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([httpErrorHandlerInterceptor])),
                provideHttpClientTesting(),
                provideRouter([{path: '**', children: []}]),
                provideMockAuthService(),
                mockProvider(NoticeService, {
                    modal,
                    // Only the modal notices are kept, which is what the interceptor looks at
                    raise: vi.fn((n: NoticeInit) => n.placement === 'modal' && modal.update(nn => [...nn.filter(x => x.key !== n.key), n])),
                }),
                mockProvider(PrincipalService, {principal, setPrincipal: vi.fn(p => principal.set(p))}),
            ],
        });
        noticeSvc = TestBed.inject(NoticeService);
        authSvc   = TestBed.inject(AuthService);
        router    = TestBed.inject(Router);
    });

    /**
     * Make a request to the given URL the backend answers with the given status and body, and return the error the
     * caller gets.
     */
    const fail = async (url: string, status: number, body: any = {}, context?: HttpContext) => {
        const req = firstValueFrom(TestBed.inject(HttpClient).get(url, {context})).catch(e => e);
        TestBed.inject(HttpTestingController).expectOne(url).flush(body, {status, statusText: 'Boom'});
        return req;
    };

    /** Navigate to the given URL, then make a request the backend answers with 401. */
    const fail401 = async (url: string) => {
        await router.navigateByUrl(url);
        await fail('/api/x', 401);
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

    it('tells a signed-in user they\'ve been signed out, in a modal that takes them to login and back', async () => {
        principal.set({id: 'u1'});
        await fail401('/manage/users');
        expect(noticeSvc.raise).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(
            {key: 'signed-out', placement: 'modal', dismissal: 'none', errorCode: 401}));
        expect(principal()).toBeUndefined();
        expect(noticeSvc.info).not.toHaveBeenCalled();

        clickAction(modal()[0]);
        expect(authSvc.afterLoginRedirectUrl).toBe('/manage/users');
        await vi.waitFor(() => expect(router.url).toBe('/auth/login'));
    });

    it('shows one signed-out modal for concurrent requests failing with 401', async () => {
        principal.set({id: 'u1'});
        await router.navigateByUrl('/manage/domains');
        const http = TestBed.inject(HttpClient);
        const reqs = ['/api/a', '/api/b', '/api/c'].map(url => firstValueFrom(http.get(url)).catch(() => undefined));
        const ctl = TestBed.inject(HttpTestingController);
        ['/api/a', '/api/b', '/api/c'].forEach(url => ctl.expectOne(url).flush({}, {status: 401, statusText: 'Boom'}));
        await Promise.all(reqs);

        // The later failures find the user gone, but the modal up: they replace it rather than adding a login prompt
        expect(modal().map(n => n.key)).toEqual(['signed-out']);
        expect(noticeSvc.raise).toHaveBeenCalledTimes(3);
        expect(noticeSvc.info).not.toHaveBeenCalled();
    });

    it('treats a 401 with another error ID as an error, keeping the user', async () => {
        principal.set({id: 'u1'});
        await fail('/api/x', 401, {id: 'bad-token'});
        expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(
            {key: 'GET /api/x', messageId: 'bad-token', errorCode: 401}));
        expect(noticeSvc.raise).not.toHaveBeenCalled();
        expect(principal()).toEqual({id: 'u1'});
    });

    it('shows a server error keyed by the request, and passes it on', async () => {
        const err = await fail('/api/x?y=1', 500, {id: 'unknown-error', details: 'boom'});
        expect(err.status).toBe(500);
        expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(
            {key: 'GET /api/x?y=1', messageId: 'unknown-error', errorCode: 500, details: 'boom'}));
    });

    it('shows a client-side error', async () => {
        const req = firstValueFrom(TestBed.inject(HttpClient).get('/api/x')).catch(e => e);
        // HttpTestingController passes the event on as the response's error, which is where the interceptor looks
        TestBed.inject(HttpTestingController).expectOne('/api/x').error(new ErrorEvent('error') as unknown as ProgressEvent);
        await req;
        expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({key: 'GET /api/x', errorCode: -1}));
    });

    it('stays out of a request that handles its errors itself', async () => {
        principal.set({id: 'u1'});
        const err = await fail('/api/x', 401, {}, new HttpContext().set(HTTP_ERROR_HANDLING, false));
        expect(err.status).toBe(401);
        expect(noticeSvc.raise).not.toHaveBeenCalled();
        expect(noticeSvc.error).not.toHaveBeenCalled();
        expect(principal()).toEqual({id: 'u1'});
    });

    it('stays out of the errors a request handles itself, only', async () => {
        const ctx = new HttpContext().set(HTTP_ERROR_IGNORED_IDS, ['captcha-required']);
        const err = await fail('/api/x', 403, {id: 'captcha-required'}, ctx);
        expect(err.status).toBe(403);
        expect(noticeSvc.error).not.toHaveBeenCalled();

        await fail('/api/x', 401, {id: 'invalid-credentials'}, ctx);
        expect(noticeSvc.error).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({messageId: 'invalid-credentials'}));
    });
});
