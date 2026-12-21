import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { ForgotPasswordComponent } from './forgot-password.component';
import { ApiGeneralService } from '../../../../generated-api';
import { provideMockApiGeneralService, provideMockConfigService, provideMockNoticeService } from '../../../_testing/_mocks';

describe('ForgotPasswordComponent', () => {

    let component: ForgotPasswordComponent;
    let fixture: ComponentFixture<ForgotPasswordComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ForgotPasswordComponent],
            providers: [
                provideRouter([]),
                provideMockNoticeService(),
                provideMockApiGeneralService(),
                provideMockConfigService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(ForgotPasswordComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    /** Submit the form with the given query param, returning the body of the resulting API request. */
    const submitWith = async (domain: string | null) => {
        const api = TestBed.inject(ApiGeneralService);
        const send = vi.spyOn(api, 'authPwdResetSendEmail').mockReturnValue(of(undefined) as any);
        vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        vi.spyOn(TestBed.inject(ActivatedRoute).snapshot.queryParamMap, 'get').mockReturnValue(domain);
        const el: HTMLElement = fixture.nativeElement;
        const input = el.querySelector<HTMLInputElement>('#email')!;
        input.value = 'user@example.com';
        input.dispatchEvent(new Event('input'));
        await fixture.whenStable();
        el.querySelector('form')!.dispatchEvent(new Event('submit'));
        await vi.waitFor(() => expect(send).toHaveBeenCalled());
        return send.mock.calls[0][0];
    };

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it.each([
        {name: 'passes on the domain the user came from', domain: '3bcdd9c0-5e9b-4724-9d87-8c520fb2b5c2', want: {email: 'user@example.com', domainId: '3bcdd9c0-5e9b-4724-9d87-8c520fb2b5c2'}},
        {name: 'sends no domain if there is none',        domain: null,                                   want: {email: 'user@example.com'}},
        {name: 'ignores an invalid domain ID',            domain: 'bad',                                  want: {email: 'user@example.com'}},
    ])('$name', async ({domain, want}) => expect(await submitWith(domain)).toEqual(want));
});
