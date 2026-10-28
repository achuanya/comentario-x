import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ConfigManagerComponent } from './config-manager.component';

describe('ConfigManagerComponent', () => {

    let component: ConfigManagerComponent;
    let fixture: ComponentFixture<ConfigManagerComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ConfigManagerComponent],
            providers: [
                provideRouter([]),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(ConfigManagerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});
