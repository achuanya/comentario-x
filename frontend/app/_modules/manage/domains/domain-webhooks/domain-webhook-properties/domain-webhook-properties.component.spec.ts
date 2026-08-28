import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainWebhookPropertiesComponent } from './domain-webhook-properties.component';
import { WebhookService } from '../../../_services/webhook.service';
import {
    provideMockApiGeneralService,
    provideMockConfigService,
    provideMockDomainSelectorService,
    provideMockNgbModal,
    provideMockToastService,
} from '../../../../../_testing/_mocks';

describe('DomainWebhookPropertiesComponent', () => {

    let component: DomainWebhookPropertiesComponent;
    let fixture: ComponentFixture<DomainWebhookPropertiesComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainWebhookPropertiesComponent],
            providers: [
                WebhookService,
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfigService(),
                provideMockDomainSelectorService(),
                provideMockNgbModal(),
                provideMockToastService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainWebhookPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('discloses no secret and no test result initially', () => {
        expect(component.secret())    .toBeUndefined();
        expect(component.testResult()).toBeUndefined();
    });
});
