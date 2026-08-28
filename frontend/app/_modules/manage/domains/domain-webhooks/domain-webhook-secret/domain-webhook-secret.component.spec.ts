import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DomainWebhookSecretComponent } from './domain-webhook-secret.component';

describe('DomainWebhookSecretComponent', () => {

    let component: DomainWebhookSecretComponent;
    let fixture: ComponentFixture<DomainWebhookSecretComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({imports: [DomainWebhookSecretComponent]}).compileComponents();
        fixture = TestBed.createComponent(DomainWebhookSecretComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('secret', '0123456789abcdef');
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('only discloses the first four characters of the secret', () => {
        const el = fixture.nativeElement.querySelector('#webhook-secret-value');
        expect(el.textContent.trim()).toBe('0123' + '•'.repeat(10));
    });
});
