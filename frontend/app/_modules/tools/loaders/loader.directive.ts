import { ComponentRef, computed, Directive, effect, EmbeddedViewRef, inject, input, signal, TemplateRef, Type, ViewContainerRef } from '@angular/core';
import { LoaderListComponent } from './loader-list/loader-list.component';
import { LoaderChartComponent } from './loader-chart/loader-chart.component';
import { LoaderCardsComponent } from './loader-cards/loader-cards.component';
import { LoaderPieComponent } from './loader-pie/loader-pie.component';
import { Loader, LoaderKind } from './loader';

const LOADER_DELAY_MS = 1000;

@Directive({
    selector: '[appLoader]',
})
export class LoaderDirective {

    private readonly templ = inject<TemplateRef<any>>(TemplateRef);
    private readonly vc    = inject(ViewContainerRef);

    /** Whether the spinning animation is shown on the component. */
    readonly appLoader = input(false);

    /** Loader kind. */
    readonly loaderKind = input<LoaderKind>('list');

    /** Component type to instantiate for the loader. */
    private readonly loaderType = computed<Type<Loader>>(() => {
        switch (this.loaderKind()) {
            case 'cards':
                return LoaderCardsComponent;
            case 'chart':
                return LoaderChartComponent;
            case 'pie':
                return LoaderPieComponent;
            default:
                return LoaderListComponent;
        }
    });

    /** Whether to show the loader. */
    private readonly show = signal(false);

    private loaderComp?: ComponentRef<Loader>;
    private templView?: EmbeddedViewRef<any>;

    constructor() {
        // Delay loader activation, hide it immediately
        let t: ReturnType<typeof setTimeout>;
        effect(onCleanup => {
            if (this.appLoader()) {
                t = setTimeout(() => this.show.set(true), LOADER_DELAY_MS);
            } else {
                this.show.set(false);
            }
            onCleanup(() => clearTimeout(t));
        });

        // Show either the loader or the content
        effect(() => {
            // Loader is shown
            if (this.show()) {
                // Remove the inserted template, if any
                this.templView?.destroy();
                this.templView = undefined;

                // Insert a loader component instead
                this.loaderComp ||= this.vc.createComponent(this.loaderType());

            } else {
                // If the loader is to be hidden, remove the loader component (if any)
                this.loaderComp?.destroy();
                this.loaderComp = undefined;

                // Instantiate a template view
                this.templView ||= this.vc.createEmbeddedView(this.templ);
            }
        });
    }
}
