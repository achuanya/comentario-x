import { computed, effect, inject, Service } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiGeneralService } from '../../../../generated-api';
import { PrincipalService } from '../../../_services/principal.service';
import { resValue } from '../../../_utils/resource';
import { NoticeService } from '../../../_services/notice.service';
import { Paths } from '../../../_utils/consts';
import { Utils } from '../../../_utils/utils';

/**
 * Service that provides the versions of the instance's components (only disclosed to a superuser), and keeps track of
 * available instance version updates.
 */
@Service()
export class VersionService {

    private readonly api          = inject(ApiGeneralService);
    private readonly principalSvc = inject(PrincipalService);
    private readonly noticeSvc    = inject(NoticeService);

    /** Refetch interval, in milliseconds: 1 hour. */
    private static readonly UPDATE_INTERVAL = 3600 * 1000;

    /** Upgrade notice key. */
    private static readonly UPGRADE_NOTICE_KEY = 'server-upgrade-available';

    /** Latest Comentario versions resource, periodically updated, and only for a superuser. */
    private readonly rsVersion = rxResource({
        params: () => this.principalSvc.principal()?.isSuperuser ? {} : undefined,
        stream: () => this.api.configVersionsGet(),
    });

    /** Versions of the server, its database and plugins, if available. Only available for a superuser. */
    readonly versions = computed(() => resValue(this.rsVersion));

    /** Current version, if available. Only available for a superuser. */
    readonly current = computed(() => this.versions()?.current);

    /** Latest release metadata, if available. Only available for a superuser. */
    readonly latestRelease = computed(() => this.versions()?.latestRelease);

    /** Whether an upgrade is available for the current Comentario version. Only available for a superuser. */
    readonly isUpgradable = computed(() => this.versions()?.isUpgradable);

    constructor() {
        // Monitor principal changes
        let t: ReturnType<typeof setInterval>;
        effect(onCleanup => {
            // Set up periodic updates for a superuser
            if (this.principalSvc.principal()?.isSuperuser) {
                t = setInterval(() => this.rsVersion.reload(), VersionService.UPDATE_INTERVAL);
            }
            onCleanup(() => clearInterval(t));
        });

        // Monitor the version resource
        effect(() => {
            const latest  = this.latestRelease();
            const upgrade = this.isUpgradable();

            // Remove any notice if no upgrade (anymore)
            if (!latest || !upgrade) {
                this.noticeSvc.retract(VersionService.UPGRADE_NOTICE_KEY);
                return;
            }

            // Announce an available upgrade via a notice
            this.noticeSvc.info({
                key:         VersionService.UPGRADE_NOTICE_KEY,
                revision:    latest.version,
                placement:   'global',
                lifetime:    'sticky',
                dismissal:   'persist',
                title:       $localize`Upgrade available`,
                messageHtml: $localize`A new Comentario release <strong>${Utils.escapeAttrValue(latest.name)}</strong> is available (you have ${Utils.escapeAttrValue(this.current())}).`,
                actions: [
                    {label: $localize`Release details`, primary: true, callback: () => open(latest.pageUrl, '_blank', 'noopener,noreferrer')},
                    {label: $localize`View instance configuration`, route: Paths.manage.config.static},
                ],
            });
        });
    }
}
