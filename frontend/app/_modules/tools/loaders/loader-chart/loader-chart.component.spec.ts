import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LoaderChartComponent } from './loader-chart.component';

describe('LoaderChartComponent', () => {

    let component: LoaderChartComponent;
    let fixture: ComponentFixture<LoaderChartComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [LoaderChartComponent],
        })
            .compileComponents();

        fixture = TestBed.createComponent(LoaderChartComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
