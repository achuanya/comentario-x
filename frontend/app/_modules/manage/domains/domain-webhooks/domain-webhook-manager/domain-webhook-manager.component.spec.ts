import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainWebhookManagerComponent } from './domain-webhook-manager.component';
import { WebhookService } from '../../../_services/webhook.service';
import {
    provideMockApiGeneralService,
    provideMockConfigService,
    provideMockDocsService,
    provideMockDomainSelectorService,
    provideMockViewFilterSortService,
} from '../../../../../_testing/_mocks';

describe('DomainWebhookManagerComponent', () => {

    let component: DomainWebhookManagerComponent;
    let fixture: ComponentFixture<DomainWebhookManagerComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainWebhookManagerComponent],
            providers: [
                WebhookService,
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDocsService(),
                provideMockDomainSelectorService(),
                provideMockViewFilterSortService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainWebhookManagerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('starts with an empty list', () => {
        expect(component.webhookRows()).toEqual([]);
        expect(component.isFull())     .toBe(false);
    });
});
