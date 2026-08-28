import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DomainWebhookDetailsComponent } from './domain-webhook-details.component';
import { WebhookService } from '../../../_services/webhook.service';
import { provideMockApiGeneralService, provideMockConfigService, provideMockDomainSelectorService } from '../../../../../_testing/_mocks';

describe('DomainWebhookDetailsComponent', () => {

    let component: DomainWebhookDetailsComponent;
    let fixture: ComponentFixture<DomainWebhookDetailsComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainWebhookDetailsComponent],
            providers: [
                WebhookService,
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDomainSelectorService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainWebhookDetailsComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('falls back to the raw event type ID while the registry is empty', () => {
        fixture.componentRef.setInput('webhook', {url: 'https://x.com/h', isEnabled: true, events: ['comment.created']});
        fixture.detectChanges();
        expect(component.eventNames()).toEqual(['comment.created']);
    });
});
