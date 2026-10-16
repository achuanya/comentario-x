import { Component, computed, input, output } from '@angular/core';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';

/**
 * A single removable tag of a list filter, naming a criterion and its value. Used by FilterTagsComponent for the
 * criteria set, and by pages for criteria of their own, so that all tags look alike.
 */
@Component({
    selector: 'app-filter-tag',
    templateUrl: './filter-tag.component.html',
    imports: [
        FaIconComponent,
    ],
    host: {
        'class':                 'badge bg-secondary d-inline-flex align-items-center gap-1 filter-tag',
        '[attr.data-criterion]': 'name()',
    },
})
export class FilterTagComponent {

    /** Optional name of the criterion, to tell the tag apart. */
    readonly name = input<string>();

    /** Display name of the criterion. */
    readonly label = input.required<string>();

    /** Display value of the criterion. */
    readonly value = input.required<string>();

    /** Accessible name of the Remove button. */
    readonly removeLabel = computed(() => $localize`Remove ${this.label()}`);

    /** Emitted when the Remove button is clicked. */
    readonly removed = output();

    // Icons
    readonly faXmark = faXmark;
}
