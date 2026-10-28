import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DomainExportComponent } from './domain-export.component';
import { provideMockApiGeneralService, provideMockConfigService, provideMockDomainSelectorService } from '../../../../_testing/_mocks';

describe('DomainExportComponent', () => {

    let component: DomainExportComponent;
    let fixture: ComponentFixture<DomainExportComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainExportComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockDomainSelectorService(),
                provideMockConfigService(),
                provideRouter([]),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainExportComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
