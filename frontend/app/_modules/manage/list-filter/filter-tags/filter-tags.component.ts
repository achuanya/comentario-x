import { Component, input } from '@angular/core';
import { FilterSelectorComponent } from '../filter-selector.component';
import { FilterTagComponent } from '../filter-tag/filter-tag.component';

/**
 * Criteria set in the filter of the given selector, shown as removable tags. Any content is shown before them, for tags
 * of the page's own, which are to be FilterTagComponents, too (see FilterSelectorComponent.ownCriteria). Nothing is shown
 * unless there's a criterion set or the page has criteria of its own. The component renders no box of its own: the tags
 * become items of the enclosing filter bar, which is a flex container with a gap.
 */
@Component({
    selector: 'app-filter-tags',
    templateUrl: './filter-tags.component.html',
    styleUrls: ['./filter-tags.component.scss'],
    imports: [
        FilterTagComponent,
    ],
})
export class FilterTagsComponent {

    /** Selector whose filter to show. */
    readonly selector = input.required<FilterSelectorComponent<any>>();
}
