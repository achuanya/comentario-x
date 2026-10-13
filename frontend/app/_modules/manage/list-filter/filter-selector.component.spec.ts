import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { mockProvider } from '../../../_testing/_mocks';
import { FilterCriterionComponent } from './filter-criterion/filter-criterion.component';
import { FilterSelectorComponent } from './filter-selector.component';
import { FilterTagsComponent } from './filter-tags/filter-tags.component';

@Component({
    template: `
        <app-filter-selector [(filter)]="filter" #sel>
            <app-filter-criterion name="color" label="Color" kind="select" [options]="[{value: 'r', label: 'Red'}]"/>
            <app-filter-criterion name="text" label="Text"/>
        </app-filter-selector>
        <app-filter-tags [selector]="sel"/>`,
    imports: [FilterCriterionComponent, FilterSelectorComponent, FilterTagsComponent],
})
class HostComponent {
    readonly filter = signal({color: '', text: ''});
}

describe('FilterSelectorComponent', () => {

    let fixture: ComponentFixture<HostComponent>;
    let host: HostComponent;
    let open: ReturnType<typeof vi.fn>;
    let dialog: {criterion: ReturnType<typeof signal>; valueModel: ReturnType<typeof signal>};

    /** Make the dialog close with the given value, or get dismissed if there's none. */
    const dialogResult = (value?: string) => open.mockImplementation(() => {
        dialog = {criterion: signal(undefined), valueModel: signal(undefined)};
        return {componentInstance: dialog, result: value === undefined ? Promise.reject() : Promise.resolve(value)};
    });

    /** Item of the given criterion in the dropdown. */
    const item = (name: string) => fixture.nativeElement.querySelector(`.filter-criterion[data-criterion="${name}"]`) as HTMLButtonElement;

    /** Click the item of the given criterion in the dropdown, and wait for the dialog to finish. */
    const pick = async (name: string) => {
        item(name).click();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    /** Text of the tags shown. */
    const tags = () =>
        Array.from(fixture.nativeElement.querySelectorAll('.filter-tag')).map(t => (t as HTMLElement).textContent!.trim());

    beforeEach(async () => {
        open = vi.fn();
        await TestBed.configureTestingModule({
            imports: [HostComponent],
            providers: [mockProvider(NgbModal, {open})],
        })
            .compileComponents();

        fixture = TestBed.createComponent(HostComponent);
        host = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('offers the criteria', () => {
        const items = Array.from(fixture.nativeElement.querySelectorAll('.filter-criterion')) as HTMLElement[];
        expect(items.map(i => i.dataset['criterion'])).toEqual(['color', 'text']);
        expect(items.map(i => i.textContent!.trim())).toEqual(['Color', 'Text']);
        expect(tags()).toEqual([]);
    });

    it('puts the value from the dialog into the filter, and removes it', async () => {
        dialogResult('r');
        await pick('color');
        expect((dialog.criterion() as FilterCriterionComponent).name()).toBe('color');
        expect(host.filter()).toEqual({color: 'r', text: ''});
        expect(tags()).toEqual(['Color Red']);

        // A criterion set can't be picked again
        expect(item('color').disabled).toBe(true);
        expect(item('text').disabled).toBe(false);
        dialogResult('foo');
        await pick('text');
        expect(host.filter()).toEqual({color: 'r', text: 'foo'});
        expect(tags()).toEqual(['Color Red', 'Text foo']);
        expect(item('text').disabled).toBe(true);
        open.mockClear();
        await pick('text');
        expect(open).not.toHaveBeenCalled();

        // Removing one makes it available again
        fixture.nativeElement.querySelector('.filter-tag[data-criterion="color"] button').click();
        fixture.detectChanges();
        expect(host.filter()).toEqual({color: '', text: 'foo'});
        expect(tags()).toEqual(['Text foo']);
        expect(item('color').disabled).toBe(false);
    });

    it('clears the filter', async () => {
        const btnClear = () => fixture.nativeElement.querySelector('#filterClear') as HTMLButtonElement;
        expect(btnClear().disabled).toBe(true);
        dialogResult('r');
        await pick('color');
        dialogResult('foo');
        await pick('text');
        expect(tags()).toEqual(['Color Red', 'Text foo']);

        expect(btnClear().disabled).toBe(false);
        btnClear().click();
        fixture.detectChanges();
        expect(host.filter()).toEqual({color: '', text: ''});
        expect(tags()).toEqual([]);
        expect(btnClear().disabled).toBe(true);
    });

    it('leaves the filter alone when the dialog is dismissed', async () => {
        dialogResult();
        await pick('color');
        expect(host.filter()).toEqual({color: '', text: ''});
    });
});
