import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { LoginComponent } from './login.component';
import { provideMockApiGeneralService, provideMockAuthService, provideMockConfigService, provideMockConfiguration, provideMockNoticeService } from '../../../_testing/_mocks';
import { NoticeService } from '../../../_services/notice.service';

describe('LoginComponent', () => {
    let component: LoginComponent;
    let fixture: ComponentFixture<LoginComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [LoginComponent],
            providers: [
                provideRouter([]),
                provideMockApiGeneralService(),
                provideMockConfiguration(),
                provideMockConfigService(),
                provideMockNoticeService(),
                provideMockAuthService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(LoginComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});

describe('LoginComponent routed', () => {

    beforeEach(() =>
        TestBed.configureTestingModule({
            providers: [
                provideRouter([{path: 'login', component: LoginComponent}]),
                provideMockApiGeneralService(),
                provideMockConfiguration(),
                provideMockConfigService(),
                provideMockNoticeService(),
                provideMockAuthService(),
            ],
        }));

    it('reports a confirmed email when the URL says so', async () => {
        await RouterTestingHarness.create('/login?confirmed=true');
        expect(TestBed.inject(NoticeService).success).toHaveBeenCalledExactlyOnceWith('email-confirmed');
    });

    it('reports nothing otherwise', async () => {
        await RouterTestingHarness.create('/login');
        expect(TestBed.inject(NoticeService).success).not.toHaveBeenCalled();
    });
});
