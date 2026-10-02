import { ComponentFixture, TestBed } from '@angular/core/testing';
import { UserPropertiesComponent } from './user-properties.component';
import { provideMockApiGeneralService, provideMockConfigService, provideMockPrincipalService, provideMockNoticeService } from '../../../../_testing/_mocks';

describe('UserPropertiesComponent', () => {

    let component: UserPropertiesComponent;
    let fixture: ComponentFixture<UserPropertiesComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [UserPropertiesComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockNoticeService(),
                provideMockPrincipalService(),
                provideMockConfigService(),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(UserPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
