import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { form, FormField } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faPlus } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService } from '../../../../../../generated-api';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { ConfigService } from '../../../../../_services/config.service';
import { WebhookService } from '../../../_services/webhook.service';
import { DomainBadgeComponent } from '../../../badges/domain-badge/domain-badge.component';
import { InfoBlockComponent } from '../../../../tools/info-block/info-block.component';
import { InfoIconComponent } from '../../../../tools/info-icon/info-icon.component';
import { ListFooterComponent } from '../../../../tools/list-footer/list-footer.component';
import { LoaderDirective } from '../../../../tools/_directives/loader.directive';
import { ViewFilterSortService } from '../../../../../_services/view-filter-sort.service';
import { Utils } from '../../../../../_utils/utils';
import { paged, resValue } from '../../../../../_utils/resource';
import { DomainWebhookHealthComponent } from '../domain-webhook-health/domain-webhook-health.component';

/** Criteria used to filter the list. */
interface DomainWebhookManagerFilter {
    /** Search substring. */
    pattern: string;
}

@Component({
    selector: 'app-domain-webhook-manager',
    templateUrl: './domain-webhook-manager.component.html',
    imports: [
        DomainBadgeComponent,
        DomainWebhookHealthComponent,
        FaIconComponent,
        FormField,
        InfoBlockComponent,
        InfoIconComponent,
        ListFooterComponent,
        LoaderDirective,
        RouterLink,
    ],
})
export class DomainWebhookManagerComponent {

    private readonly api               = inject(ApiGeneralService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);
    private readonly configSvc         = inject(ConfigService);
    private readonly webhookSvc        = inject(WebhookService);

    /** Domain/user metadata. */
    readonly domainMeta = this.domainSelectorSvc.domainMeta;

    /** Whether new webhooks can be registered at all on this instance. */
    readonly webhooksEnabled = this.webhookSvc.enabled;

    /** Max. number of webhooks allowed per domain. */
    readonly maxPerDomain = this.configSvc.staticConfig.webhooksMaxPerDomain;

    readonly filterModel = signal<DomainWebhookManagerFilter>({pattern: ''});

    readonly filterForm = form(this.filterModel);

    /** Create a filter signal. */
    readonly filter = inject(ViewFilterSortService).filterSignal<DomainWebhookManagerFilter>('domainWebhookManager', this.filterModel);

    /** Current page number, reset on filter change. */
    readonly pageNum = linkedSignal(() => Utils.dependentValue(1, this.filter));

    /** Resource for the last requested webhook page. */
    readonly rsWebhooksPage = rxResource({
        params: () => this.domainMeta().domain ?
            ({domainId: this.domainMeta().domain!.id!, filter: this.filter(), pageNum: this.pageNum()}) :
            undefined,
        stream:       ({params}) => this.api.domainWebhookList(params.domainId, params.filter.pattern, params.pageNum),
        defaultValue: {webhooks: []},
    });

    /** Loaded list of webhooks. */
    readonly webhooks = paged(this.rsWebhooksPage.snapshot, this.pageNum, v => v.webhooks);

    /** Loaded webhooks, each with its subscribed event types resolved into human-readable names. */
    readonly webhookRows = computed(() =>
        this.webhooks().map(webhook => ({webhook, eventNames: (webhook.events ?? []).map(e => this.webhookSvc.eventName(e))})));

    /** Whether there are more results to load. */
    readonly canLoadMore = computed(() => this.configSvc.canLoadMore(resValue(this.rsWebhooksPage)?.webhooks));

    /** Whether the list is narrowed down by a filter, in which case its length says nothing about the domain. */
    readonly isFiltered = computed(() => !!this.filter().pattern);

    /** Whether the domain has used up all of its webhook slots. */
    readonly isFull = computed(() => !this.isFiltered() && this.webhooks().length >= this.maxPerDomain);

    /** Whether a new webhook can be registered on the domain. */
    readonly canAdd = computed(() => this.webhooksEnabled() && !this.isFull());

    // Icons
    readonly faPlus = faPlus;

    loadMore() {
        this.pageNum.update(i => i+1);
    }
}
