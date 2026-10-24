import { Component, computed, effect, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { JsonPipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { combineLatest, EMPTY, Observable, of, switchMap } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faAngleDown, faPlugCircleExclamation } from '@fortawesome/free-solid-svg-icons';
import { NgbCollapse } from '@ng-bootstrap/ng-bootstrap';
import { PluginService } from '../_services/plugin.service';
import { PluginRouteData } from '../../../_models/models';
import { PlugContext, PlugLayout, UIPlug } from '../_models/plugs';
import { PluginConfig } from '../../../../generated-api';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { NoticeComponent } from '../../tools/notice/notice.component';

@Component({
    selector: 'app-plugin-plug',
    templateUrl: './plugin-plug.component.html',
    imports: [
        SpinnerDirective,
        JsonPipe,
        NgbCollapse,
        FaIconComponent,
        NoticeComponent,
    ],
})
export class PluginPlugComponent {

    private readonly route = inject(ActivatedRoute);
    private readonly pluginService = inject(PluginService);

    private readonly elementHost = viewChild<ElementRef<HTMLDivElement>>('elementHost');

    /** Plugin route data, optionally provided on the current route. */
    private readonly routeData = this.route.snapshot.data as PluginRouteData | undefined;

    /**
     * Context of a routed plug in a location that has one, taken from the route: a domain page's domain is the one in
     * the route of the domain's part of the Control Center, which it's a child of, and a user page's user the one in
     * its own route. It follows the route, since moving to the same page of another domain or user doesn't recreate the
     * component.
     */
    private readonly routeContext = toSignal<PlugContext | undefined>(
        PluginPlugComponent.routeContextFrom(this.route, this.routeData?.plug?.location));

    /** Plug to create a component for. If empty, assumes the current RouteData is to be used. */
    readonly plug = input<UIPlug>();

    /**
     * Context to pass to the plug's element, if its location provides one. Each field is set as a property on the
     * element: before it's attached to the DOM, and then in place whenever the context changes.
     */
    readonly context = input<PlugContext>();

    /** How the plug is laid out in its location. See PlugLayout for the options. */
    readonly layout = input<PlugLayout>('block');

    /** Context to pass to the plug's element: the one given, or the one taken from the route. */
    private readonly plugContext = computed<PlugContext | undefined>(() => this.context() ?? this.routeContext());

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

    /** Locations whose plugs are pages taking their context from the route: the context field, and the route param it's in. */
    private static readonly RouteContexts: Record<string, {field: string, param: string}> = {
        'domain.page': {field: 'domainId', param: 'domainId'},
        'user.page':   {field: 'userId',   param: 'id'},
    };

    /**
     * Return the context the given route provides for a plug in the given location, which follows the route.
     * @param route Route of the plug's page.
     * @param location Location of the plug.
     */
    private static routeContextFrom(route: ActivatedRoute, location: string | undefined): Observable<PlugContext | undefined> {
        const rc = location ? PluginPlugComponent.RouteContexts[location] : undefined;
        if (!rc) {
            return of(undefined);
        }
        return combineLatest(route.pathFromRoot.map(r => r.paramMap))
            .pipe(map(pms => {
                // Find the first truthy param from any paramMap of routes in the path
                const v = pms.map(pm => pm.get(rc.param)).find(id => !!id);
                return v ? {[rc.field]: v} as unknown as PlugContext : undefined;
            }));
    }

    constructor() {
        effect(() => this.load());

        // Update the element's properties in place on a context change, rather than recreating it
        effect(() => {
            const ctx = this.plugContext();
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
            this.plugElement = this.pluginService.insertElement(host.nativeElement, tag, undefined, untracked(this.plugContext));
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
