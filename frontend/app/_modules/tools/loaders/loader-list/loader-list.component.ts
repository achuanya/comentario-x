import { Component, computed, input } from '@angular/core';
import { Loader } from '../loader';
import { Utils } from '../../../../_utils/utils';

@Component({
    selector: 'app-loader-list',
    templateUrl: './loader-list.component.html',
})
export class LoaderListComponent implements Loader {

    /** Number of placeholder "items" to show. */
    readonly numItems = input(3);

    /** Indices of the placeholder items to iterate over. */
    readonly items = computed(() => Utils.range(this.numItems()));
}
