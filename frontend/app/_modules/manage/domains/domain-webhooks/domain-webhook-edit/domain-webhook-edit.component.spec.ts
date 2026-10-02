import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DomainWebhookEditComponent } from './domain-webhook-edit.component';
import { WebhookService } from '../../../_services/webhook.service';
import {
    provideMockActivatedRoute,
    provideMockApiGeneralService,
    provideMockConfigService,
    provideMockDocsService,
    provideMockDomainSelectorService,
    provideMockNoticeService,
} from '../../../../../_testing/_mocks';

describe('DomainWebhookEditComponent', () => {

    let component: DomainWebhookEditComponent;
    let fixture: ComponentFixture<DomainWebhookEditComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainWebhookEditComponent],
            providers: [
                WebhookService,
                provideMockActivatedRoute(),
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
