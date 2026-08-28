import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DomainWebhookHealthComponent } from './domain-webhook-health.component';
import { DomainWebhook } from '../../../../../../generated-api';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';
import { provideLanguage } from '../../../../../../environments/languages';

describe('DomainWebhookHealthComponent', () => {

    let component: DomainWebhookHealthComponent;
    let fixture: ComponentFixture<DomainWebhookHealthComponent>;

    /** Make a webhook with the given overrides on top of a healthy, never-delivered one. */
    const webhook = (props: Partial<DomainWebhook>): DomainWebhook =>
        ({url: 'https://example.com/hook', isEnabled: true, events: ['comment.created'], ...props});

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports:   [DomainWebhookHealthComponent],
            providers: [provideLanguage()],
        })
            .compileComponents();
        fixture = TestBed.createComponent(DomainWebhookHealthComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('has no health without a webhook', () => {
        expect(component.health()).toBeUndefined();
    });

    [
        {name: 'the failure streak',   wh: {countFailStreak: 3},                                    want: '3 failures in a row'},
        {name: 'a single failure',     wh: {countFailStreak: 1},                                    want: '1 failure in a row'},
        {name: 'the disable reason',   wh: {isEnabled: false, disabledReason: 'endpoint is gone'},  want: 'endpoint is gone'},
    ]
        .forEach(test =>
            it(`renders ${test.name}`, () => {
                fixture.componentRef.setInput('webhook', webhook(test.wh));
                fixture.detectChanges();
                expect(fixture.nativeElement.querySelector('.webhook-health-details').textContent.trim()).toBe(test.want);
            }));

    it('omits the details when asked to', () => {
        fixture.componentRef.setInput('webhook', webhook({countFailStreak: 3}));
        fixture.componentRef.setInput('withDetails', false);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.webhook-health-details')).toBeNull();
    });

    [
        {name: 'auto-disabled',          want: 'disabled', wh: {isEnabled: false, disabledReason: '20 consecutive delivery failures'}},
        {name: 'auto-disabled, enabled', want: 'disabled', wh: {isEnabled: true,  disabledReason: 'delivery failing without interruption for 7 days'}},
        {name: 'switched off',           want: 'off',      wh: {isEnabled: false}},
        {name: 'failing',                want: 'failing',  wh: {countFailStreak: 3}},
        {name: 'failing after success',  want: 'failing',  wh: {countFailStreak: 1, lastSuccessTime: '2026-08-01T10:00:00Z'}},
        {name: 'healthy',                want: 'ok',       wh: {lastSuccessTime: '2026-08-01T10:00:00Z'}},
        {name: 'never delivered',        want: 'idle',     wh: {}},
        {name: 'zero last success',      want: 'idle',     wh: {lastSuccessTime: DatetimePipe.ZERO_DATE}},
    ]
        .forEach(test =>
            it(`reports a ${test.name} webhook as '${test.want}'`, () => {
                fixture.componentRef.setInput('webhook', webhook(test.wh));
                fixture.detectChanges();
                expect(component.health()).toBe(test.want);
            }));
});
