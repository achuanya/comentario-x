import { Component, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject } from 'rxjs';
import { HomeComponent } from './home.component';
import { provideMockAuthService, provideMockConfigService, provideMockNoticeService, provideMockPrincipalService } from '../_testing/_mocks';
import { AuthService } from '../_services/auth.service';
import { NoticeService } from '../_services/notice.service';
import { PrincipalService } from '../_services/principal.service';
import { Paths } from '../_utils/consts';
import { Principal } from '../../generated-api';

@Component({template: ''})
class BlankComponent {}

describe('HomeComponent', () => {

    let component: HomeComponent;
    let fixture: ComponentFixture<HomeComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [HomeComponent],
            providers: [
                provideRouter([{path: '**', component: BlankComponent}]),
                provideMockConfigService(),
                provideMockAuthService(),
                provideMockNoticeService(),
                provideMockPrincipalService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(HomeComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});

describe('HomeComponent routed', () => {

    let router: Router;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {path: '',   component: HomeComponent, pathMatch: 'full'},
                    {path: '**', component: BlankComponent},
                ]),
                provideMockConfigService(),
                provideMockAuthService(),
                provideMockNoticeService(),
                provideMockPrincipalService(),
            ],
        });
        router = TestBed.inject(Router);
    });

    /** Navigate to the home page with the given URL, then wait for any redirect it makes. */
    const open = async (url: string) => {
        const h = await RouterTestingHarness.create(url);
        await h.fixture.whenStable();
        return h;
    };

    it('redirects an anonymous user to login', async () => {
        await open('/');
        expect(router.url).toBe(Paths.auth.login);
    });

    it('redirects an authenticated user to the dashboard', async () => {
        (TestBed.inject(PrincipalService).isAuthenticated as WritableSignal<boolean>).set(true);
        await open('/');
        expect(router.url).toBe(Paths.manage.dashboard);
    });

    it('reports an unsubscription', async () => {
        await open('/?unsubscribed=true');
        expect(TestBed.inject(NoticeService).success).toHaveBeenCalledExactlyOnceWith('unsubscribed-ok');
        expect(router.url).toBe(Paths.auth.login);
    });

    it('passes a password reset token on to the password reset page', async () => {
        await open('/?passwordResetToken=tok');
        expect(router.url).toBe(Paths.auth.resetPassword);
        expect(router.lastSuccessfulNavigation()?.extras.state).toEqual({token: 'tok'});
    });

    it('logs in with an auth token, then goes to the given path', async () => {
        const loggedIn = new Subject<Principal>();
        const login = vi.spyOn(TestBed.inject(AuthService), 'loginViaToken').mockReturnValue(loggedIn);
        const h = await open('/?authToken=tok&path=%2Fmanage%2Fdomains');
        expect(login).toHaveBeenCalledExactlyOnceWith('tok', false);

        // Still anonymous while the login is underway
        expect(router.url).toBe(Paths.auth.login);

        // Once logged in, off to the given path
        loggedIn.next({});
        await h.fixture.whenStable();
        expect(router.url).toBe('/manage/domains');
    });
});
