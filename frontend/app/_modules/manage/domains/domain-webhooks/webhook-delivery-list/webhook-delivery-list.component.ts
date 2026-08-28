import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { form, FormField } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ApiGeneralService, WebhookDeliveryStatus } from '../../../../../../generated-api';
import { ConfigService } from '../../../../../_services/config.service';
import { WebhookService } from '../../../_services/webhook.service';
import { ListFooterComponent } from '../../../../tools/list-footer/list-footer.component';
import { LoaderDirective } from '../../../../tools/_directives/loader.directive';
import { WebhookDeliveryStatusBadgeComponent } from '../../../badges/webhook-delivery-status-badge/webhook-delivery-status-badge.component';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';
import { paged, resValue } from '../../../../../_utils/resource';
import { Utils } from '../../../../../_utils/utils';

/**
 * The delivery log of a single webhook: what was sent, when, and how the endpoint reacted. Paged, and filterable by
 * status, because the interesting rows are usually the failed ones.
 */
@Component({
    selector: 'app-webhook-delivery-list',
    templateUrl: './webhook-delivery-list.component.html',
    imports: [
        DatetimePipe,
        FormField,
        ListFooterComponent,
        LoaderDirective,
        RouterLink,
        WebhookDeliveryStatusBadgeComponent,
    ],
})
export class WebhookDeliveryListComponent {

    private readonly api        = inject(ApiGeneralService);
    private readonly configSvc  = inject(ConfigService);
    private readonly webhookSvc = inject(WebhookService);

    /** ID of the webhook to display the delivery log of. */
    readonly webhookId = input<string>();

    readonly filterModel = signal<{status: WebhookDeliveryStatus | ''}>({status: ''});

    readonly filterForm = form(this.filterModel);

    /** Current page number, reset on filter change. */
    readonly pageNum = linkedSignal(() => Utils.dependentValue(1, this.filterModel));

    /** Resource for the last requested delivery page. */
    readonly rsDeliveriesPage = rxResource({
        params: () => this.webhookId() ?
            ({webhookId: this.webhookId()!, status: this.filterModel().status, pageNum: this.pageNum()}) :
            undefined,
        stream:       ({params}) => this.api.domainWebhookDeliveryList(params.webhookId, params.status || undefined, params.pageNum),
        defaultValue: {deliveries: []},
    });

    /** Loaded list of deliveries. */
    readonly deliveries = paged(this.rsDeliveriesPage.snapshot, this.pageNum, v => v.deliveries);

    /** Loaded deliveries, each with its event type resolved into a human-readable name. */
    readonly deliveryRows = computed(() =>
        this.deliveries().map(delivery => ({delivery, eventName: this.webhookSvc.eventName(delivery.eventType)})));

    /** Whether there are more results to load. */
    readonly canLoadMore = computed(() => this.configSvc.canLoadMore(resValue(this.rsDeliveriesPage)?.deliveries));

    loadMore() {
        this.pageNum.update(i => i+1);
    }
}
