import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app.component';
import { provideMockApiGeneralService, provideMockAuthService, provideMockConfigService, provideMockConfiguration } from '../_testing/_mocks';
import { provideLanguage } from '../../environments/languages';

describe('AppComponent', () => {

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [AppComponent],
            providers: [
                provideMockConfiguration(),
                provideMockConfigService(),
                provideMockApiGeneralService(),
                provideMockAuthService(),
                provideLanguage(),
                provideRouter([]),
            ],
        })
            .compileComponents();
    });

    it('creates the app', () => {
        const fixture = TestBed.createComponent(AppComponent);
        const app = fixture.componentInstance;
        expect(app).toBeTruthy();
    });

    it('has \'Comentario\' as title', () => {
        const fixture = TestBed.createComponent(AppComponent);
        const app = fixture.componentInstance;
        expect(app.title).toEqual('Comentario');
    });
});
