import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainAttrsEditComponent } from './domain-attrs-edit.component';
import { provideMockApiGeneralService, provideMockDialogService, provideMockDomainEventService, provideMockDomainSelectorService } from '../../../../_testing/_mocks';

describe('DomainAttrsEditComponent', () => {

    let component: DomainAttrsEditComponent;
    let fixture: ComponentFixture<DomainAttrsEditComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainAttrsEditComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockDialogService(),
                provideMockDomainEventService(),
                provideMockDomainSelectorService(),
                provideRouter([]),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(DomainAttrsEditComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
