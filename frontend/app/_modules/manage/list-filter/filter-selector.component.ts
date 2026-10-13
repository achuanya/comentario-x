import { Component, computed, contentChildren, inject, input, model, output } from '@angular/core';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faFilter } from '@fortawesome/free-solid-svg-icons';
import { NgbDropdownModule, NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { FilterCriterionComponent } from './filter-criterion/filter-criterion.component';
import { FilterValueDialogComponent } from './filter-value-dialog/filter-value-dialog.component';

/**
 * "Filter" dropdown offering the criteria given as FilterCriterionComponent children. Picking one opens a dialog for
 * its value, which is then put into the filter model; an empty value means the criterion isn't set. A criterion already
 * set can't be picked again, only removed. The dropdown also offers clearing the whole filter. The criteria set can be
 * shown with FilterTagsComponent.
 */
@Component({
    selector: 'app-filter-selector',
    templateUrl: './filter-selector.component.html',
    imports: [
        NgbDropdownModule,
        FaIconComponent,
    ],
})
export class FilterSelectorComponent<F extends Record<keyof F, string>> {

    private readonly modal = inject(NgbModal);

    /** Filter model, keyed by criterion name. */
    readonly filter = model.required<F>();

    /**
     * Whether the page narrows the list down by criteria of its own, outside the filter model, which makes the filter
     * clearable even with none of its criteria set. The page is then to remove those on clearing.
     */
    readonly ownCriteria = input(false);

    /** Emitted when the filter is cleared. */
    readonly cleared = output();

    /** Criteria the list can be filtered by. */
    readonly criteria = contentChildren(FilterCriterionComponent);

    /** Criteria set in the filter, in the order they're given. */
    readonly active = computed(() => this.criteria().filter(c => this.value(c)));

    /** Whether there's anything to clear. */
    readonly clearable = computed(() => this.active().length > 0 || this.ownCriteria());

    // Icons
    readonly faFilter = faFilter;

    /**
     * Get a value of the given criterion in a dialog, and put it into the filter, unless the dialog is dismissed.
     */
    async add(c: FilterCriterionComponent) {
        const mr = this.modal.open(FilterValueDialogComponent);
        const dlg = mr.componentInstance as FilterValueDialogComponent;
        dlg.criterion.set(c);
        try {
            this.set(c, await mr.result);
        } catch {
            // Dismissed
        }
    }

    /**
     * Return the value of the given criterion in the filter, or an empty string if it isn't set.
     */
    value(c: FilterCriterionComponent): string {
        return (this.filter() as Record<string, string>)[c.name()] ?? '';
    }

    /**
     * Remove the given criterion from the filter.
     */
    remove(c: FilterCriterionComponent) {
        this.set(c, '');
    }

    /**
     * Remove all criteria from the filter, including those not offered at the moment.
     */
    clear() {
        this.filter.update(f => Object.fromEntries(Object.keys(f).map(k => [k, ''])) as F);
        this.cleared.emit();
    }

    private set(c: FilterCriterionComponent, value: string) {
        this.filter.update(f => ({...f, [c.name()]: value}));
    }
}
