import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WebhookDeliveryListComponent } from './webhook-delivery-list.component';
import { WebhookService } from '../../../_services/webhook.service';
import { provideMockApiGeneralService, provideMockConfigService } from '../../../../../_testing/_mocks';

describe('WebhookDeliveryListComponent', () => {

    let component: WebhookDeliveryListComponent;
    let fixture: ComponentFixture<WebhookDeliveryListComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [WebhookDeliveryListComponent],
            providers: [
                WebhookService,
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfigService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(WebhookDeliveryListComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('starts unfiltered and on the first page', () => {
        expect(component.filterModel().status).toBe('');
        expect(component.pageNum())          .toBe(1);
    });
});
