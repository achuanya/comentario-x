import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainUserEditComponent } from './domain-user-edit.component';
import { provideMockApiGeneralService, provideMockConfigService, provideMockDomainSelectorService, provideMockNoticeService } from '../../../../../_testing/_mocks';

describe('DomainUserEditComponent', () => {

    let component: DomainUserEditComponent;
    let fixture: ComponentFixture<DomainUserEditComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainUserEditComponent],
            providers: [
                provideMockConfigService(),
                provideMockApiGeneralService(),
                provideMockNoticeService(),
                provideMockDomainSelectorService(),
                provideRouter([]),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(DomainUserEditComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
