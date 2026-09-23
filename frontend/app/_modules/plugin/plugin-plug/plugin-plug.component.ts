import { booleanAttribute, Component, computed, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { JsonPipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { EMPTY, Observable, switchMap } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faAngleDown, faPlugCircleExclamation } from '@fortawesome/free-solid-svg-icons';
import { NgbCollapse } from '@ng-bootstrap/ng-bootstrap';
import { PluginService } from '../_services/plugin.service';
import { PluginRouteData } from '../../../_models/models';
import { PlugContext, UIPlug } from '../_models/plugs';
import { PluginConfig } from '../../../../generated-api';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';

@Component({
    selector: 'app-plugin-plug',
    templateUrl: './plugin-plug.component.html',
    imports: [
        SpinnerDirective,
        JsonPipe,
        NgbCollapse,
        FaIconComponent,
    ],
})
export class PluginPlugComponent {

    private readonly pluginService = inject(PluginService);

    private readonly elementHost = viewChild<ElementRef<HTMLDivElement>>('elementHost');

    /** Plugin route data, optionally provided on the current route. */
    private readonly routeData = inject(ActivatedRoute).snapshot.data as PluginRouteData | undefined;

    /** Plug to create a component for. If empty, assumes the current RouteData is to be used. */
    readonly plug = input<UIPlug>();

    /**
     * Context to pass to the plug's element, if its location provides one. Each field is set as a property on the
     * element: before it's attached to the DOM, and then in place whenever the context changes.
     */
    readonly context = input<PlugContext>();

    /**
     * Whether the plug is rendered inline, within the surrounding text flow (as a badge would be). An inline plug shows
     * a small spinner while the plugin is loading, and a load error as an icon badge rather than an alert.
     */
    readonly inline = input(false, {transform: booleanAttribute});

    /** Plugin ID to use. */
    readonly pluginId = computed(() => this.plug()?.pluginId ?? this.routeData?.plugin?.id);

    /** Plug component tag to use. */
    readonly plugTag = computed(() => this.plug()?.componentTag ?? this.routeData?.plug?.componentTag);

    /** Configuration of the plugin. */
    readonly pluginConfig = computed<PluginConfig | undefined>(() => {
        const id = this.pluginId();
        return id ? this.pluginService.pluginConfig(id) : undefined;
    });

    /** Plugin availability observable. */
    private readonly pluginAvailable$ = computed<Observable<boolean>>(() => {
        const id = this.pluginId();
        return id ? this.pluginService.pluginAvailable(id) : EMPTY;
    });

    /** Plugin availability status. */
    readonly pluginAvailable = toSignal(
        toObservable(this.pluginAvailable$).pipe(switchMap(o => o), catchError(err => this.handlePluginError(err))));

    /** Plugin load error, if any. */
    readonly pluginError = signal<any>(undefined);

    /** Whether technical error details are collapsed. */
    collapseErrorDetails = true;

    /** Created custom element. */
    private plugElement?: HTMLElement;

    // Icons
    readonly faAngleDown             = faAngleDown;
    readonly faPlugCircleExclamation = faPlugCircleExclamation;

    constructor() {
        effect(() => this.load());

        // Update the element's properties in place on a context change, rather than recreating it
        effect(() => {
            const ctx = this.context();
            if (ctx && this.plugElement) {
                Object.assign(this.plugElement, ctx);
            }
        });
    }

    /**
     * Remove the existing plug element, if any.
     * @private
     */
    private removeElement(): void {
        if (this.plugElement) {
            this.elementHost()?.nativeElement.removeChild(this.plugElement);
            this.plugElement = undefined;
        }
    }

    /**
     * Load the specified plugin plug.
     * @private
     */
    private load() {
        const tag = this.plugTag();
        const avail = this.pluginAvailable();
        const host = this.elementHost();

        // Remove any existing plug
        this.removeElement();

        // Recreate the element, if the plugin is operational
        if (tag && avail && host) {
            this.plugElement = this.pluginService.insertElement(host.nativeElement, tag, undefined, untracked(this.context));
        }
    }

    /**
     * Catch the provided error and emit it as the pluginError signal.
     * @param err Error to handle.
     * @private
     */
    private handlePluginError(err: any): Observable<never> {
        this.pluginError.set(err);
        return EMPTY;
    }
}
