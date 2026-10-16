import { ComponentFixture, TestBed } from '@angular/core/testing';
import { submit } from '@angular/forms/signals';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { mockProvider } from '../../../../_testing/_mocks';
import { FilterCriterionComponent } from '../filter-criterion/filter-criterion.component';
import { FilterValueDialogComponent } from './filter-value-dialog.component';

describe('FilterValueDialogComponent', () => {

    let fixture: ComponentFixture<FilterValueDialogComponent>;
    let component: FilterValueDialogComponent;
    let close: ReturnType<typeof vi.fn>;

    /** Make a criterion with the given inputs and edit it in the dialog. */
    const edit = (inputs: Record<string, any>) => {
        const cf = TestBed.createComponent(FilterCriterionComponent);
        Object.entries({name: 'foo', label: 'Foo', ...inputs}).forEach(([k, v]) => cf.componentRef.setInput(k, v));
        component.criterion.set(cf.componentInstance);
        fixture.detectChanges();
    };

    const el = (selector: string) => fixture.nativeElement.querySelector(selector) as HTMLElement | null;

    beforeEach(async () => {
        close = vi.fn();
        await TestBed.configureTestingModule({
            imports: [FilterValueDialogComponent],
            providers: [mockProvider(NgbActiveModal, {close, dismiss: vi.fn()})],
        })
            .compileComponents();

        fixture = TestBed.createComponent(FilterValueDialogComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('picks an option with a single click', () => {
        edit({kind: 'select', options: [{value: 'a', label: 'A'}, {value: 'b', label: 'B'}]});
        expect(el('.modal-title')!.textContent).toBe('Foo');
        expect(el('#filterApply')).toBeNull();

        (el('.filter-option[data-value="a"]') as HTMLButtonElement).click();
        expect(close).toHaveBeenCalledWith('a');
    });

    it('applies an entered value', async () => {
        edit({kind: 'date'});
        expect(el('#filterValue')!.getAttribute('type')).toBe('date');
        expect((el('#filterApply') as HTMLButtonElement).disabled).toBe(true);

        component.valueModel.set({value: '2026-10-13'});
        await submit(component.valueForm);
        expect(close).toHaveBeenCalledWith('2026-10-13');
    });

    it('trims an entered value', async () => {
        edit({});
        component.valueModel.set({value: '  pasted\n'});
        await submit(component.valueForm);
        expect(close).toHaveBeenCalledWith('pasted');
    });

    it('applies no empty value nor one not matching the pattern', async () => {
        edit({pattern: /^\d+$/});
        await submit(component.valueForm);
        component.valueModel.set({value: '12x'});
        expect(component.valueForm.value().invalid()).toBe(true);
        await submit(component.valueForm);
        expect(close).not.toHaveBeenCalled();

        component.valueModel.set({value: '12'});
        expect(component.valueForm.value().invalid()).toBe(false);
    });
});
