import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FederatedLoginComponent } from './federated-login.component';
import { provideMockApiGeneralService, provideMockAuthService, provideMockConfigService, provideMockConfiguration, provideMockNoticeService } from '../../../_testing/_mocks';

describe('FederatedLoginComponent', () => {

    let component: FederatedLoginComponent;
    let fixture: ComponentFixture<FederatedLoginComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [FederatedLoginComponent],
            providers: [
                provideMockConfiguration(),
                provideMockApiGeneralService(),
                provideMockNoticeService(),
                provideMockAuthService(),
                provideMockConfigService(),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(FederatedLoginComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
