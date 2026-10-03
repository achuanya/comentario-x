import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ResetPasswordComponent } from './reset-password.component';
import { Configuration } from '../../../../generated-api';
import { provideMockApiGeneralService, provideMockNoticeService } from '../../../_testing/_mocks';

describe('ResetPasswordComponent', () => {

    let component: ResetPasswordComponent;
    let fixture: ComponentFixture<ResetPasswordComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ResetPasswordComponent],
            providers: [
                {provide: Configuration, useValue: new Configuration()},
                provideMockApiGeneralService(),
                provideMockNoticeService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(ResetPasswordComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
