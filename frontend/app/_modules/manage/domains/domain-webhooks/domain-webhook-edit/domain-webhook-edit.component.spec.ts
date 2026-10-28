import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { DomainWebhookEditComponent } from './domain-webhook-edit.component';
import { WebhookService } from '../../../_services/webhook.service';
import {
    provideMockApiGeneralService,
    provideMockConfigService,
    provideMockDocsService,
    provideMockDomainSelectorService,
    provideMockNoticeService,
} from '../../../../../_testing/_mocks';
import { ApiGeneralService } from '../../../../../../generated-api';

describe('DomainWebhookEditComponent', () => {

    let component: DomainWebhookEditComponent;
    let fixture: ComponentFixture<DomainWebhookEditComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainWebhookEditComponent],
            providers: [
                WebhookService,
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDocsService(),
                provideMockDomainSelectorService(),
                provideMockNoticeService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainWebhookEditComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('rejects a webhook subscribed to nothing', () => {
        expect(component.webhookEditForm.events().valid()).toBe(false);
    });

    it('makes an HTML-safe element ID out of an event type ID', () => {
        expect(component.htmlIdFor('comment.created')).toBe('event-comment-created');
    });
});

describe('DomainWebhookEditComponent routed', () => {

    let webhookGet: ReturnType<typeof vi.spyOn>;

    const open = async (url: string) => {
        TestBed.configureTestingModule({
            providers: [
                WebhookService,
                provideRouter(
                    [
                        {path: 'webhooks/new',      component: DomainWebhookEditComponent, data: {new: true}},
                        {path: 'webhooks/:id/edit', component: DomainWebhookEditComponent},
                    ],
                    withComponentInputBinding()),
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDocsService(),
                provideMockDomainSelectorService(),
                provideMockNoticeService(),
            ],
        });
        webhookGet = vi.spyOn(TestBed.inject(ApiGeneralService), 'domainWebhookGet')
            .mockReturnValue(of({webhook: {id: 'w1', url: 'https://example.com/hook', name: 'Hook', isEnabled: false, events: []}}) as any);
        const h = await RouterTestingHarness.create();
        const c = await h.navigateByUrl(url, DomainWebhookEditComponent);
        h.detectChanges();
        return {h, c};
    };

    it('starts a new webhook blank, without loading anything', async () => {
        const {h, c} = await open('/webhooks/new');
        expect(c.isNew).toBe(true);
        expect(webhookGet).not.toHaveBeenCalled();
        expect(c.webhookEditModel()).toEqual(expect.objectContaining({url: '', name: '', isEnabled: true}));
        expect(h.routeNativeElement?.querySelector('h1')?.textContent).toContain('New webhook');
    });

    it('loads the webhook in the route for editing', async () => {
        const {h, c} = await open('/webhooks/w1/edit');
        expect(c.isNew).toBe(false);
        expect(webhookGet).toHaveBeenCalledExactlyOnceWith('w1');
        expect(c.webhookEditModel()).toEqual(expect.objectContaining({url: 'https://example.com/hook', name: 'Hook', isEnabled: false}));
        expect(h.routeNativeElement?.querySelector('h1')?.textContent).toContain('Edit webhook');
    });
});
