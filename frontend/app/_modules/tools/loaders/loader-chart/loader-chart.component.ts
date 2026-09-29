import { Component, computed, input } from '@angular/core';
import { Loader } from '../loader';
import { Utils } from '../../../../_utils/utils';

@Component({
    selector: 'app-loader-chart',
    styleUrl: './loader-chart.component.scss',
    templateUrl: './loader-chart.component.html',
})
export class LoaderChartComponent implements Loader {

    /** Number of rows to show. */
    readonly rows = input(10);

    /** Number of columns to show. */
    readonly columns = input(4);

    /** Table cells to display, arranged in rows (a two-dimensional array). */
    readonly rowItems = computed(() => Array.from({length: this.rows()}, () => Utils.range(this.columns())));
}
