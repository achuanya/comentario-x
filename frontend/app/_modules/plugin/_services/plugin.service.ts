import { inject, Service } from '@angular/core';
import { DOCUMENT, Location } from '@angular/common';
import { Route, Router } from '@angular/router';
import { BehaviorSubject, EMPTY, first, forkJoin, materialize, Observable, switchMap, takeWhile, tap, throwError, timeout, timer } from 'rxjs';
import { filter, map } from 'rxjs/operators';
import { IconDefinition, IconName } from '@fortawesome/free-solid-svg-icons';
import { PluginPlugComponent } from '../plugin-plug/plugin-plug.component';
import { ConfigService } from '../../../_services/config.service';
import { PluginRouteData } from '../../../_models/models';
import { PluginConfig, PluginUIIcon, PluginUIPlugConfig } from '../../../../generated-api';
import { UILogo, UIPlug } from '../_models/plugs';
import { PluginMessageService } from './plugin-message.service';
import { Utils } from '../../../_utils/utils';

/**
 * Plugin config/status entry.
 */
interface PluginConfigAndStatus {
    /**
     * Plugin configuration as received from the backend.
     */
    config: PluginConfig;
    /**
     * Plugin availability status:
     *   * `false` means not available yet;
     *   * `true` means available;
     *   * Error state means plugin resource load or initialisation failed.
     */
    status: Observable<boolean>;
}

/** Kind of page a plug with a path makes, which decides where it's routed. */
type PluginPageKind = 'controlCenter' | 'domain' | 'user' | 'standalone';

@Service()
export class PluginService {

    /** The host's own logo, shown unless a plugin replaces it. */
    static readonly DefaultLogo: UILogo = {url: 'images/logo.svg', iconUrl: 'images/icon.svg', alt: 'Comentario'};

    private readonly doc       = inject<Document>(DOCUMENT);
    private readonly router    = inject(Router);
    private readonly configSvc = inject(ConfigService);

    /** Map of plugin config/status entries by plugin ID. */
    private readonly plugins: Record<string, PluginConfigAndStatus> = {};

    constructor() {
        // Inject PluginMessageService to instantiate it
        inject(PluginMessageService);
    }

    /**
     * Initialise the service.
     */
    async init(): Promise<void> {
        // Because this is invoked as a part of the app init process, we need to wait for the config to arrive
        await this.configSvc.init();

        // Reload the routing config when ready
        this.updateRoutes();

        // Create plugin status entries
        this.createStatusEntries();
        return Promise.resolve();
    }

    /**
     * Return config for a plugin with the given ID, or undefined if this ID is unknown.
     * @param id ID of the plugin to return config for.
     */
    pluginConfig(id: string): PluginConfig | undefined {
        return this.plugins[id]?.config;
    }

    /**
     * Return availability status observable for a plugin with the given ID. If this ID is unknown, return a completed
     * Observable.
     * @param id ID of the plugin to return status for.
     */
    pluginAvailable(id: string): Observable<boolean> {
        return this.plugins[id]?.status ?? EMPTY;
    }

    /**
     * Return a list of plugin configurations, each containing only UI plugs for the specified location.
     * @param location UI plug locations to keep.
     */
    uiPlugsForLocation(location: string): UIPlug[] | undefined {
        // Since this method is invoked AFTER the app is initialised, it's safe to refer to the pluginConfig here
        return this.configSvc.pluginConfig.plugins
            // Make a flat list of all plugin plugs
            ?.flatMap(plugin =>
                plugin.uiPlugs
                    ?.filter(plug => plug.location === location)
                    .map((plug, idx) => {
                        const id = Utils.makeId(plugin.id, plug.location, String(idx));
                        return {
                            pluginId:     plugin.id,
                            pluginPath:   plugin.path,
                            id,
                            location:     plug.location,
                            label:        plug.label,
                            icon:         plug.icon && this.iconDefinition(id, plug.icon),
                            componentTag: plug.componentTag,
                            path:         plug.path ?? '',
                        };
                    }) ??
                []);
    }

    /**
     * Return the logo to show in the UI: the replacement supplied by a plugin, with the URLs resolved against the base
     * URL, or the host's own if no plugin replaces it. What the plugin leaves out is the host's own as well.
     */
    logo(): UILogo {
        // Since this method is invoked AFTER the app is initialised, it's safe to refer to the configs here
        const logo = this.configSvc.pluginConfig.logo;
        if (!logo) {
            return PluginService.DefaultLogo;
        }
        const baseUrl = this.configSvc.staticConfig.baseUrl;
        return {
            url:     Location.joinWithSlash(baseUrl, logo.url),
            iconUrl: logo.iconUrl ? Location.joinWithSlash(baseUrl, logo.iconUrl) : PluginService.DefaultLogo.iconUrl,
            alt:     logo.alt || PluginService.DefaultLogo.alt,
        };
    }

    /**
     * Return the kind of page a plug in the given location makes, if it has a path: a Control Center page (a sidebar.*
     * one, listed in the sidebar), a page in a domain's part of the Control Center (domain.page), a page of a user's
     * (user.page), or a standalone page (any other location).
     * @param location Plug location to check.
     */
    private static pageKind(location: string): PluginPageKind {
        switch (location) {
            case 'domain.page':
                return 'domain';
            case 'user.page':
                return 'user';
        }
        return location.startsWith('sidebar.') ? 'controlCenter' : 'standalone';
    }

    /**
     * Add an arbitrary element the current DOM.
     * @param parent Parent element.
     * @param tag Element tag to instantiate.
     * @param attrs Any additional element attributes.
     * @param props Any properties to set on the element. They're set before the element is added to the DOM, so that a
     *              custom element sees them as soon as it's connected.
     * @return The created element.
     */
    insertElement(parent: HTMLElement, tag: string, attrs?: Record<string, any>, props?: object): HTMLElement {
        const el = this.doc.createElement(tag);
        if (attrs) {
            Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, String(v)));
        }
        if (props) {
            Object.assign(el, props);
        }
        parent.appendChild(el);
        return el;
    }

    /**
     * Create plugin status entries based on the provided config.
     */
    private createStatusEntries() {
        // Iterate the known plugins
        this.configSvc.pluginConfig.plugins?.forEach(plugin => {
            // Create a caching subject for plugin's availability
            const status = new BehaviorSubject<boolean>(false);

            // Wait for all required resources to complete loading (or error)
            forkJoin(this.pluginResources(this.configSvc.staticConfig.baseUrl, plugin))
                .pipe(
                    // Catch completion and errors
                    materialize(),
                    // Convert completion to true, rethrow any error
                    map(n => {
                        switch (n.kind) {
                            case 'C':
                                return true;
                            case 'E':
                                throw Error(n.error);
                        }
                        return false;
                    }),
                    // Once ready, wait for the plugin to register its custom elements (if any)
                    switchMap(b => b ? this.waitForCustomElements(plugin) : EMPTY),
                )
                // Subscribe to the observable to start loading resources, in the background, right away
                .subscribe({
                    error: err => status.error(err),
                    complete: () => status.next(true),
                });

            // Create a status entry
            this.plugins[plugin.id] = {config: plugin, status};
        });
    }


    /**
     * Embed all the necessary resource of the plugin and return an observable for waiting on each of them.
     * @param baseUrl The base URL (origin) for fetching the resources.
     * @param plugin Plugin whose resource to embed.
     */
    private pluginResources(baseUrl: string, plugin: PluginConfig): Observable<unknown>[] {
        return plugin.uiResources
                ?.map(res => {
                    switch (res.type) {
                        case 'script':
                            return this.insertScript(Location.joinWithSlash(baseUrl, res.url));
                    }
                    return throwError(() => `Unrecognised resource type '${res.type}' for plugin '${plugin.id}'`);
                }) ??
            [];
    }

    /**
     * Add a script node to the current DOM.
     * @param url URL of the script resource.
     * @return Observable for the script load or error.
     */
    private insertScript(url: string): Observable<HTMLScriptElement> {
        // Create a new script node. It has to be a module: plugin bundles are ES modules that happen to carry no
        // import/export statement, and a classic script would run them in the global scope, where their minified
        // top-level names collide with this app's own, silently and unpredictably
        const script = this.doc.createElement('script');
        script.type = 'module';
        script.src = url;
        script.async = true;

        // Insert the script node into the DOM
        this.doc.body.appendChild(script);

        // Make an observable for the script
        return this.fromScript(script);
    }

    /**
     * Convert the given script element into an observable that emits and completes as soon as the script load is
     * complete, or errors if the script load fails.
     * @param script The script element.
     */
    private fromScript(script: HTMLScriptElement): Observable<HTMLScriptElement> {
        return new Observable<HTMLScriptElement>(sub => {
            script.onload = () => {
                sub.next(script);
                sub.complete();
            };
            script.onerror = error => sub.error({message: 'Script load failed', url: script.src, error});
        })
            // Add a load timeout
            .pipe(timeout({
                first: 30_000,
                meta:  {message: 'Script load timeout', url: script.src},
            }));
    }

    /**
     * Return routes of the plugin pages that belong in the Control Center, to be added to its children. Each one is at
     * "plugin/<plugin_path>/<plug_path>", relative to the Control Center.
     */
    controlCenterRoutes(): Route[] {
        const routes = this.plugRoutes('controlCenter');
        return routes.length ? [{path: 'plugin', children: routes}] : [];
    }

    /**
     * Return routes of the plugin pages that belong in a domain's part of the Control Center, to be added to the
     * children of the domain's route. Each one is at "plugin/<plugin_path>/<plug_path>", relative to the domain.
     */
    domainPageRoutes(): Route[] {
        const routes = this.plugRoutes('domain');
        return routes.length ? [{path: 'plugin', children: routes}] : [];
    }

    /**
     * Return routes of the plugin pages of a user, to be added next to the user's own pages. Each one is at
     * "plugin/<plugin_path>/<plug_path>", relative to the user's properties page.
     */
    userPageRoutes(): Route[] {
        const routes = this.plugRoutes('user');
        return routes.length ? [{path: 'plugin', children: routes}] : [];
    }

    /**
     * Update the currently configured routing data by adding plugin routes to the list. Control Center, domain and user
     * pages aren't among them, since they're routed by the Control Center itself (see controlCenterRoutes(),
     * domainPageRoutes() and userPageRoutes()).
     */
    private updateRoutes() {
        // If there's any route, replace the plugin routes with an up-to-date route list
        const routes = this.plugRoutes('standalone');
        if (routes.length) {
            this.router.resetConfig(
                this.router.config.map(r => r.path === 'plugin' ? {...r, children: routes} : r));
        }
    }

    /**
     * Return routes for the plugin plugs having an own path, i.e. making a page, of the given kind.
     * @param kind Kind of the pages to return the routes of.
     */
    private plugRoutes(kind: PluginPageKind): Route[] {
        return this.configSvc.pluginConfig.plugins
            ?.flatMap(plugin => {
                const paths: any = {};
                return plugin.uiPlugs
                    // Filter out plugs without a path (they make no page), and those of the other kinds
                    ?.filter(plug => plug.path && PluginService.pageKind(plug.location) === kind)
                    // Filter out repeated paths
                    .filter(plug => paths[plug.path!] ? false : (paths[plug.path!] = true))
                    // Map to a route
                    .map(plug => this.getPlugRoute(plugin, plug)) ??
                    [];
            }) ??
            [];
    }

    /**
     * Return a FontAwesome icon definition for the given plugin-supplied icon, so that it's drawn exactly as the host's
     * own icons are.
     * @param id Unique ID of the plug the icon belongs to, which serves as the icon's name.
     * @param icon Icon supplied by the plugin.
     */
    private iconDefinition(id: string, icon: PluginUIIcon): IconDefinition {
        return {prefix: 'fas', iconName: id as IconName, icon: [icon.width, icon.height, [], '', icon.path]};
    }

    /**
     * Return a route spec for the given plugin and UI plug. The route maps to the PluginPlugComponent, which is used
     * for rendering "standalone" components, i.e. those having an own path.
     */
    private getPlugRoute = (plugin: PluginConfig, plug: PluginUIPlugConfig): Route => {
        return {
            path:      `${plugin.path}/${plug.path}`,
            component: PluginPlugComponent,
            title:     plug.label,
            data:      {plugin, plug} as PluginRouteData,
        };
    };

    /**
     * Wait until all the custom element tags declared by a plugin are registered in the CustomElementRegistry. Complete
     * the result observable once all custom element tags are registered, or error if timed out.
     */
    private waitForCustomElements(plugin: PluginConfig): Observable<any> {
        // Make a map of all known plugin component tags
        const tags: Record<string, boolean> = {};
        plugin.uiPlugs?.map(p => p.componentTag).forEach(t => t && (tags[t] = true));

        // Check for undefined custom elements, four times per second, until none left
        let remaining = Object.keys(tags);
        return timer(0, 250)
            .pipe(
                // Remove the tags that are defined now
                tap(() => remaining = remaining.filter(t => !customElements.get(t))),
                // Stop as soon as the list of remaining tags is empty
                takeWhile(() => remaining.length > 0),
                // Convert errors and completion into emissions
                materialize(),
                // Let only errors and completion signals through
                filter(n => n.kind !== 'N'),
                // Grab the first one, then complete
                first(),
                // Wait up to 10 seconds until all components are known
                timeout({
                    first: 10_000,
                    meta: {message: `Timed out waiting for custom elements tags for plugin '${plugin.id}': [${remaining.join(', ')}]`},
                }));
    }
}
