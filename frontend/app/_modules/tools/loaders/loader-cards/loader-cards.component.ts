import { Component, computed, input } from '@angular/core';
import { Loader } from '../loader';
import { Utils } from '../../../../_utils/utils';

@Component({
    selector: 'app-loader-cards',
    templateUrl: './loader-cards.component.html',
})
export class LoaderCardsComponent implements Loader {

    /** Number of placeholder cards to show. */
    readonly numItems = input(4);

    /** Indices of the placeholder cards to iterate over. */
    readonly items = computed(() => Utils.range(this.numItems()));

}
