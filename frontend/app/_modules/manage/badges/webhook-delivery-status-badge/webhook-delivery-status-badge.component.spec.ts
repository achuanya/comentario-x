import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WebhookDeliveryStatusBadgeComponent } from './webhook-delivery-status-badge.component';
import { WebhookDeliveryStatus } from '../../../../../generated-api';

describe('WebhookDeliveryStatusBadgeComponent', () => {

    let component: WebhookDeliveryStatusBadgeComponent;
    let fixture: ComponentFixture<WebhookDeliveryStatusBadgeComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({imports: [WebhookDeliveryStatusBadgeComponent]}).compileComponents();
        fixture = TestBed.createComponent(WebhookDeliveryStatusBadgeComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('renders nothing without a status', () => {
        expect(component.classes())  .toBe('');
        expect(component.innerText()).toBe('');
    });

    [
        {in: WebhookDeliveryStatus.Pending, text: 'Pending',   cls: 'badge bg-secondary text-light'},
        {in: WebhookDeliveryStatus.Sending, text: 'Sending',   cls: 'badge bg-info text-light'},
        {in: WebhookDeliveryStatus.Success, text: 'Delivered', cls: 'badge bg-success text-light'},
        {in: WebhookDeliveryStatus.Failed,  text: 'Failed',    cls: 'badge bg-danger text-light'},
        {in: WebhookDeliveryStatus.Dropped, text: 'Dropped',   cls: 'badge bg-warning text-light'},
    ]
        .forEach(test =>
            it(`renders status '${test.in}'`, () => {
                fixture.componentRef.setInput('status', test.in);
                fixture.detectChanges();
                expect(component.innerText()).toBe(test.text);
                expect(component.classes())  .toBe(test.cls);
            }));
});
