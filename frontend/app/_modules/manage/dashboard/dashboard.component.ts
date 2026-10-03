import { Component, computed, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { ApiGeneralService, StatsTotals } from '../../../../generated-api';
import { processingStatus } from '../../../_utils/processing-status';
import { MetricCardComponent } from './metric-card/metric-card.component';
import { StatsComponent } from '../stats/stats/stats.component';
import { LoaderDirective } from '../../tools/loaders/loader.directive';
import { ConfigService } from '../../../_services/config.service';
import { InstanceConfigItemKey } from '../../../_models/config';
import { Paths } from '../../../_utils/consts';
import { PrincipalService } from '../../../_services/principal.service';
import { NoticeOutletComponent } from '../../tools/notice-outlet/notice-outlet.component';

@Component({
    selector: 'app-dashboard',
    templateUrl: './dashboard.component.html',
    imports: [
        MetricCardComponent,
        StatsComponent,
        LoaderDirective,
        RouterLink,
        NoticeOutletComponent,
    ],
})
export class DashboardComponent implements OnInit {

    private readonly api       = inject(ApiGeneralService);
    private readonly configSvc = inject(ConfigService);

    /** Currently authenticated principal. */
    readonly principal = inject(PrincipalService).principal;

    /** Number of days to request. */
    readonly numDays = this.configSvc.staticConfig.pageViewStatsMaxDays;

    /** User's total figures, displayed as metric cards. */
    totals?: StatsTotals;

    /** Daily page counts, displayed on the background of the "Pages you moderate" card. */
    domainPageCounts?: number[];

    /** Daily page counts, displayed on the background of the "Domain users you managed" card. */
    domainUserCounts?: number[];

    /** Whether the current user has any role on any domain. `undefined` until becomes known. */
    hasData?: boolean;

    /** Whether the current user is able to register a new domain. `undefined` until becomes known. */
    readonly canAddDomain = computed(() => this.configSvc.dynamicConfig()?.get(InstanceConfigItemKey.operationNewOwnerEnabled)?.val);

    readonly Paths = Paths;
    readonly loading = processingStatus();

    async ngOnInit() {
        // Fetch the totals from the backend. Serialise data fetching to unburden the backend
        const t = await this.loading.run(this.api.dashboardTotals());
        this.totals = t;
        this.hasData =
            t.countUsersTotal >= 0 || // Superuser; regular users have this set to -1 (unknown)
            t.countDomainsOwned + t.countDomainsModerated + t.countDomainsCommenter + t.countDomainsReadonly > 0;

        // Fetch domain page stats
        this.domainPageCounts = await firstValueFrom(this.api.dashboardDailyStats('domainPages', this.numDays));

        // Fetch domain user stats
        this.domainUserCounts = await firstValueFrom(this.api.dashboardDailyStats('domainUsers', this.numDays));
    }
}
