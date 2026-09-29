import { Component } from '@angular/core';
import { Loader } from '../loader';

@Component({
    selector: 'app-loader-pie',
    templateUrl: './loader-pie.component.html',
    styleUrls: ['./loader-pie.component.scss'],
})
export class LoaderPieComponent implements Loader {}
