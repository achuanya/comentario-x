import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainPageMoveDataComponent } from './domain-page-move-data.component';
import { provideMockApiGeneralService, provideMockDialogService, provideMockDomainSelectorService } from '../../../../../_testing/_mocks';

describe('DomainPageMoveDataComponent', () => {

    let component: DomainPageMoveDataComponent;
    let fixture: ComponentFixture<DomainPageMoveDataComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainPageMoveDataComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockDialogService(),
                provideMockDomainSelectorService(),
                provideRouter([]),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainPageMoveDataComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
