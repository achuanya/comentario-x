import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FilterTagComponent } from './filter-tag.component';

describe('FilterTagComponent', () => {

    let fixture: ComponentFixture<FilterTagComponent>;
    let el: HTMLElement;

    /** Set the given inputs, and render. */
    const setInputs = (inputs: Record<string, any>) => {
        Object.entries(inputs).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
        fixture.detectChanges();
    };

    const value = () => el.querySelector('.filter-tag-value') as HTMLElement;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [FilterTagComponent],
        })
            .compileComponents();

        fixture = TestBed.createComponent(FilterTagComponent);
        el = fixture.nativeElement;
        setInputs({label: 'Color', value: 'Red'});
    });

    it('names the criterion and its value', () => {
        expect(el.classList).toContain('filter-tag');
        expect(el.classList).toContain('badge');
        expect(el.querySelector('.filter-tag-label')!.textContent).toBe('Color');
        expect(value().textContent).toBe('Red');
    });

    it('is told apart by an optional name', () => {
        expect(el.hasAttribute('data-criterion')).toBe(false);
        setInputs({name: 'color'});
        expect(el.dataset['criterion']).toBe('color');
    });

    it('emits removed on clicking Remove', () => {
        const removed = vi.fn();
        fixture.componentInstance.removed.subscribe(removed);

        const btn = el.querySelector('button') as HTMLButtonElement;
        expect(btn.title).toBe('Remove');
        expect(btn.getAttribute('aria-label')).toBe('Remove Color');
        btn.click();
        expect(removed).toHaveBeenCalledTimes(1);
    });
});
