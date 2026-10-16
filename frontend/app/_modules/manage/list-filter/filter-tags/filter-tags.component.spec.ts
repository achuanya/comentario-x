import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FilterCriterionComponent, FilterOption } from '../filter-criterion/filter-criterion.component';
import { FilterSelectorComponent } from '../filter-selector.component';
import { FilterTagComponent } from '../filter-tag/filter-tag.component';
import { FilterTagsComponent } from './filter-tags.component';

@Component({
    template: `
        <app-filter-selector [(filter)]="filter" [ownCriteria]="own()" #sel>
            <app-filter-criterion name="color" label="Color" kind="select" [options]="colors"/>
            @if (offerSize()) {
                <app-filter-criterion name="size" label="Size"/>
            }
            <app-filter-criterion name="text" label="Text"/>
        </app-filter-selector>
        <app-filter-tags [selector]="sel">
            @if (own()) {
                <app-filter-tag name="own" label="Own" value="tag"/>
            }
        </app-filter-tags>`,
    imports: [FilterCriterionComponent, FilterSelectorComponent, FilterTagComponent, FilterTagsComponent],
})
class HostComponent {
    readonly colors: FilterOption[] = [{value: 'r', label: 'Red'}, {value: 'g', label: 'Green'}];
    readonly filter = signal({color: '', size: '', text: ''});
    readonly offerSize = signal(true);
    readonly own = signal(true);
}

describe('FilterTagsComponent', () => {

    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;

    /** Elements of the tags shown, including the page's own. */
    const tagEls = () => Array.from(fixture.nativeElement.querySelectorAll('.filter-tag')) as HTMLElement[];

    /** Criteria of the tags shown, including the page's own. */
    const tags = () => tagEls().map(t => t.dataset['criterion']);

    /** Text of the tags shown, including the page's own. */
    const texts = () => tagEls().map(t => t.textContent!.replace(/\s+/g, ' ').trim());

    /** Remove button of the tag of the given criterion. */
    const btnRemove = (name: string) =>
        fixture.nativeElement.querySelector(`.filter-tag[data-criterion="${name}"] button`) as HTMLButtonElement;

    /** Update the filter with the given values, and render. */
    const setFilter = (values: Partial<ReturnType<HostComponent['filter']>>) => {
        host.filter.update(f => ({...f, ...values}));
        fixture.detectChanges();
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [HostComponent],
        })
            .compileComponents();

        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('shows only the page\'s own tags when no criterion is set', () => {
        expect(tags()).toEqual(['own']);
    });

    it('shows nothing without criteria set nor of the page\'s own', () => {
        host.own.set(false);
        fixture.detectChanges();
        expect(tags()).toEqual([]);
        expect(fixture.nativeElement.querySelector('app-filter-tags').children.length).toBe(0);

        setFilter({text: 'foo'});
        expect(tags()).toEqual(['text']);
    });

    it('shows the criteria set after the page\'s own tags, in the order the criteria are given', () => {
        setFilter({text: 'foo', color: 'r'});
        expect(tags()).toEqual(['own', 'color', 'text']);
    });

    it('names the criterion and its value', () => {
        // An option's label stands for its value, any other value for itself
        setFilter({color: 'g', text: 'foo'});
        expect(texts()).toEqual(['Own tag', 'Color Green', 'Text foo']);

        // An option no longer offered (say, a stored value) is shown as is
        setFilter({color: 'blue'});
        expect(texts()).toEqual(['Own tag', 'Color blue', 'Text foo']);
    });

    it('follows the filter', () => {
        setFilter({size: 'XL'});
        expect(tags()).toEqual(['own', 'size']);
        setFilter({size: 'L'});
        expect(texts()).toEqual(['Own tag', 'Size L']);
        setFilter({size: ''});
        expect(tags()).toEqual(['own']);
    });

    it('leaves out a criterion not offered, even when set', () => {
        setFilter({size: 'XL', text: 'foo'});
        host.offerSize.set(false);
        fixture.detectChanges();
        expect(tags()).toEqual(['own', 'text']);

        // It's back once offered again
        host.offerSize.set(true);
        fixture.detectChanges();
        expect(tags()).toEqual(['own', 'size', 'text']);
    });

    it('removes a criterion from the filter', () => {
        setFilter({color: 'r', size: 'XL', text: 'foo'});
        expect(btnRemove('size').title).toBe('Remove');

        btnRemove('size').click();
        fixture.detectChanges();
        expect(host.filter()).toEqual({color: 'r', size: '', text: 'foo'});
        expect(tags()).toEqual(['own', 'color', 'text']);
    });
});
