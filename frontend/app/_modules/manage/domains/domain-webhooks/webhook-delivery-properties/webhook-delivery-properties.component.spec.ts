import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WebhookDeliveryPropertiesComponent } from './webhook-delivery-properties.component';
import { WebhookService } from '../../../_services/webhook.service';
import {
    provideMockApiGeneralService,
    provideMockConfigService,
    provideMockDomainSelectorService,
    provideMockNgbModal,
    provideMockNoticeService,
} from '../../../../../_testing/_mocks';

describe('WebhookDeliveryPropertiesComponent', () => {

    let component: WebhookDeliveryPropertiesComponent;
    let fixture: ComponentFixture<WebhookDeliveryPropertiesComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WebhookDeliveryPropertiesComponent],
            providers: [
                WebhookService,
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDomainSelectorService(),
                provideMockNgbModal(),
                provideMockNoticeService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(WebhookDeliveryPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('has no payload without a delivery', () => {
        expect(component.payload()).toBe('');
    });
});
