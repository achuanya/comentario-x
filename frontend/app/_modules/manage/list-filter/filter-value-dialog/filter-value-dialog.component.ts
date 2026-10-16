import { Component, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { form, FormField, FormRoot, pattern, required } from '@angular/forms/signals';
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap';
import { FilterCriterionComponent } from '../filter-criterion/filter-criterion.component';

/**
 * Modal dialog for entering or picking the value of a filter criterion. Closes with the value, or gets dismissed.
 */
@Component({
    selector: 'app-filter-value-dialog',
    templateUrl: './filter-value-dialog.component.html',
    imports: [
        FormField,
        FormRoot,
        NgTemplateOutlet,
    ],
})
export class FilterValueDialogComponent {

    readonly activeModal = inject(NgbActiveModal);

    /** Criterion whose value is edited. */
    readonly criterion = signal<FilterCriterionComponent | undefined>(undefined);

    readonly valueModel = signal({value: ''});

    readonly valueForm = form(
        this.valueModel,
        p => {
            required(p.value);
            pattern(p.value, () => this.criterion()?.pattern());
        },
        // The value is trimmed, as it's often pasted from elsewhere
        {submission: {action: async f => this.activeModal.close(f.value().value().trim())}});
}
