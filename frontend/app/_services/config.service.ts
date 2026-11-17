import { computed, effect, inject, Injector, Service } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { map } from 'rxjs/operators';
import { NgbConfig } from '@ng-bootstrap/ng-bootstrap';
import { ApiGeneralService, CaptchaInfo, InstancePluginConfig, InstanceStaticConfig } from '../../generated-api';
import { DynamicConfig } from '../_models/config';
import { PrincipalService } from './principal.service';

declare global {
    // noinspection JSUnusedGlobalSymbols
    interface Window {
        Cypress?: never; // Set when run under Cypress
    }
}

@Service()
export class ConfigService {

    private readonly injector = inject(Injector);
    private readonly api = inject(ApiGeneralService);
    private readonly principalSvc = inject(PrincipalService);

    /** Whether the system is running under an end-2-end test. */
    readonly isUnderTest = !!window.Cypress;

    private _staticConfig?: InstanceStaticConfig;
    private _pluginConfig?: InstancePluginConfig;

    /** Instance config resource.*/
    private readonly rsConfig = rxResource({stream: () => this.api.configGet()});

    /**
     * Dynamic instance configuration as a signal. Since fetching happens during the app's initialisation, the value is
     * always available (after that), but it will error if config fetching failed.
     */
    readonly dynamicConfig = computed<DynamicConfig>(() => new DynamicConfig(this.rsConfig.value()?.dynamicConfig));

    /**
     * CAPTCHA in effect on the Administration UI, undefined if no action requires one. Unlike the rest of the static
     * config, it follows the dynamic config, which decides it.
     */
    readonly captcha = computed<CaptchaInfo | undefined>(() => this.rsConfig.value()?.staticConfig?.captcha);

    /** Enabled extensions resource. */
    readonly rsExtensions = rxResource({
        // This endpoint requires the user to be authenticated
        params: () => this.principalSvc.isAuthenticated() ? {} : undefined,
        stream: () => this.api.configExtensionsGet().pipe(map(r => r.extensions)),
    });

    constructor() {
        // Disable animations with e2e to speed up the tests
        inject(NgbConfig).animation = !this.isUnderTest;
    }

    /**
     * Static instance configuration obtained from the server. Only available after the app initialisation has finished.
     */
    get staticConfig(): InstanceStaticConfig {
        if (!this._staticConfig) {
            throw Error('App initialisation is not complete, no static config available yet.');
        }
        return this._staticConfig;
    }

    /**
     * Plugin instance configuration obtained from the server. Only available after the app initialisation has finished.
     */
    get pluginConfig(): InstancePluginConfig {
        if (!this._pluginConfig) {
            throw Error('App initialisation is not complete, no plugin config available yet.');
        }
        return this._pluginConfig;
    }
    /**
     * Initialise the app configuration.
     */
    async init(): Promise<void> {
        return new Promise((resolve, reject) => {
            const ref = effect(
                () => {
                    switch (this.rsConfig.status()) {
                        // Reject on config load error
                        case 'error':
                            reject(this.rsConfig.error());
                            break;

                        // Config is available
                        case 'resolved': {
                            // Cache static/plugin configs
                            const cfg = this.rsConfig.value()!;
                            this._staticConfig = cfg.staticConfig;
                            this._pluginConfig = cfg.pluginConfig ?? {};

                            // Resolve the init promise
                            resolve();
                            break;
                        }

                        // Any other status: keep waiting
                        default:
                            return;
                    }
                    ref.destroy();
                },
                {injector: this.injector});
        });
    }

    /**
     * Returns whether the length of the provided array (representing a portion of fetched data) is equal to the
     * configured result page size, or greater.
     * @param d The array to check.
     */
    canLoadMore(d: any[] | null | undefined): boolean {
        return (d?.length ?? 0) >= this.staticConfig.resultPageSize;
    }

    /**
     * Trigger an update of the dynamic configuration.
     */
    dynamicReload(): void {
        this.rsConfig.reload();
    }
}
