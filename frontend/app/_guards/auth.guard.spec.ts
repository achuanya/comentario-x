import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterModule } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { mockProvider, provideMockAuthService, provideMockPrincipalService } from '../_testing/_mocks';
import { AuthGuard } from './auth.guard';
import { AuthService } from '../_services/auth.service';
import { PrincipalService } from '../_services/principal.service';
import { Paths } from '../_utils/consts';
import { Principal } from '../../generated-api';

@Component({template: ''})
class BlankComponent {}

describe('AuthGuard', () => {

    let guard: AuthGuard;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [RouterModule.forRoot([])],
            providers: [
                provideMockAuthService(),
                provideMockPrincipalService(),
            ],
        });
        guard = TestBed.inject(AuthGuard);
    });

    it('is created', () => {
        expect(guard).toBeTruthy();
    });
});

describe('AuthGuard routed', () => {

    const setup = (principal: Principal | undefined) =>
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {path: 'manage', canMatch: [AuthGuard.isAuthenticatedMatch], children: [{path: '**', component: BlankComponent}]},
                    {path: '**',     component: BlankComponent},
                ]),
                provideMockAuthService(),
                mockProvider(PrincipalService, {principalAsync: Promise.resolve(principal)}),
            ],
        });

    it('lets an authenticated user in', async () => {
        setup({id: 'u1'});
        await RouterTestingHarness.create('/manage/domains');
        expect(TestBed.inject(Router).url).toBe('/manage/domains');
        expect(TestBed.inject(AuthService).afterLoginRedirectUrl).toBeUndefined();
    });

    it('sends an anonymous user to login, keeping the full URL to come back to', async () => {
        setup(undefined);
        await RouterTestingHarness.create('/manage/domains/d1/comments/c1?action=approve');
        expect(TestBed.inject(Router).url).toBe(Paths.auth.login);
        expect(TestBed.inject(AuthService).afterLoginRedirectUrl).toBe('/manage/domains/d1/comments/c1?action=approve');
    });
});
