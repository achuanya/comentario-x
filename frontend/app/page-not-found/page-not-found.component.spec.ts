import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { PageNotFoundComponent } from './page-not-found.component';

describe('PageNotFoundComponent', () => {

    let component: PageNotFoundComponent;
    let fixture: ComponentFixture<PageNotFoundComponent>;
    let el: HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
                imports: [PageNotFoundComponent],
                providers: [provideRouter([])],
            })
            .compileComponents();

        fixture = TestBed.createComponent(PageNotFoundComponent);
        component = fixture.componentInstance;
        el = fixture.nativeElement;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('shows the error code and heading', () => {
        expect(el.querySelector('.display-1')?.textContent).toBe('404');
        expect(el.querySelector('h1')?.textContent).toBe('Page Not Found');
    });

    it('has a single heading', () => {
        expect(el.querySelectorAll('h1').length).toBe(1);
    });

    it('links to the home page', () => {
        const link = el.querySelector<HTMLAnchorElement>('a.btn');
        expect(link?.textContent).toBe('Home page');
        expect(link?.getAttribute('href')).toBe('/');
    });
});
