import { Component, contentChild, Directive, inject, input, TemplateRef } from '@angular/core';
import { FieldTree } from '@angular/forms/signals';

/** Option of a 'select' criterion. */
export interface FilterOption {
    /** Value stored in the filter. */
    value: string;
    /** Display name of the value. */
    label: string;
}

/** Kind of a criterion, which determines how its value is entered. */
export type FilterCriterionKind = 'select' | 'text' | 'date';

/** Context of a custom value editor template. */
export interface FilterValueEditorContext {
    /** Value field to bind the editor to. */
    $implicit: FieldTree<string>;
}

/**
 * Custom value editor of a criterion, which takes the place of the one its kind provides. Usage:
 *   <ng-template appFilterValueEditor let-field> <input [formField]="field" ...> </ng-template>
 */
@Directive({
    selector: 'ng-template[appFilterValueEditor]',
})
export class FilterValueEditorDirective {
    readonly template = inject<TemplateRef<FilterValueEditorContext>>(TemplateRef);
}

/**
 * Child component of FilterSelectorComponent, specifying a criterion the list can be filtered by.
 */
@Component({
    selector: 'app-filter-criterion',
    template: '',
})
export class FilterCriterionComponent {

    /** Key of the criterion in the filter model. */
    readonly name = input.required<string>();

    /** Display name of the criterion. */
    readonly label = input.required<string>();

    /** Kind of the criterion. */
    readonly kind = input<FilterCriterionKind>('text');

    /** Options to pick from, for the 'select' kind. */
    readonly options = input<FilterOption[]>([]);

    /** Optional placeholder of the value input, for the 'text' kind. */
    readonly placeholder = input<string>();

    /** Optional pattern the value must match, for the 'text' kind. */
    readonly pattern = input<RegExp>();

    /** Optional custom value editor. */
    readonly editor = contentChild(FilterValueEditorDirective);

    /**
     * Return the display name of the given value: the label of its option, if any, otherwise the value itself.
     */
    valueLabel(value: string): string {
        return this.options().find(o => o.value === value)?.label ?? value;
    }
}
