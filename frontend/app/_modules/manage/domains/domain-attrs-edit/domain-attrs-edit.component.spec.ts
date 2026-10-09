import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DomainAttrsEditComponent } from './domain-attrs-edit.component';
import { provideMockActivatedRoute, provideMockApiGeneralService, provideMockDialogService, provideMockDomainEventService, provideMockDomainSelectorService } from '../../../../_testing/_mocks';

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
                provideMockActivatedRoute(),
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
