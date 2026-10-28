import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { EmailUpdateComponent } from './email-update.component';
import { provideMockApiGeneralService, provideMockAuthService } from '../../../../_testing/_mocks';

describe('EmailUpdateComponent', () => {

    let component: EmailUpdateComponent;
    let fixture: ComponentFixture<EmailUpdateComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [EmailUpdateComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockAuthService(),
                provideRouter([]),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(EmailUpdateComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
