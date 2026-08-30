import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { DecimalPipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faArrowLeft, faPaperPlane } from '@fortawesome/free-solid-svg-icons';
import { Highlight } from 'ngx-highlightjs';
import { ApiGeneralService } from '../../../../../../generated-api';
import { Paths } from '../../../../../_utils/consts';
import { processingStatus } from '../../../../../_utils/processing-status';
import { resValue } from '../../../../../_utils/resource';
import { ToastService } from '../../../../../_services/toast.service';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { WebhookService } from '../../../_services/webhook.service';
import { ConfirmDirective } from '../../../../tools/_directives/confirm.directive';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';
import { WebhookDeliveryStatusBadgeComponent } from '../../../badges/webhook-delivery-status-badge/webhook-delivery-status-badge.component';

@Component({
    selector: 'app-webhook-delivery-properties',
    templateUrl: './webhook-delivery-properties.component.html',
    imports: [
        ConfirmDirective,
        DatetimePipe,
        FaIconComponent,
        NoDataComponent,
        RouterLink,
        SpinnerDirective,
        WebhookDeliveryStatusBadgeComponent,
        DecimalPipe,
        Highlight,
    ],
})
export class WebhookDeliveryPropertiesComponent {

    private readonly router     = inject(Router);
    private readonly api        = inject(ApiGeneralService);
    private readonly toastSvc   = inject(ToastService);
    private readonly webhookSvc = inject(WebhookService);

    /** ID of the delivery to display properties for. */
    readonly deliveryId = input<string>();

    /** Whether webhooks are enabled on this instance. */
    readonly webhooksEnabled = this.webhookSvc.enabled;

    /** The current domain signal. */
    readonly domain = inject(DomainSelectorService).domain;

    /** Resource of the delivery in question. */
    readonly rsDelivery = rxResource({
        params: () => this.deliveryId() ? {id: this.deliveryId()!} : undefined,
        stream: ({params}) => this.api.domainWebhookDeliveryGet(params.id),
    });

    /** The delivery in question. */
    readonly delivery = computed(() => resValue(this.rsDelivery)?.delivery);

    /** Human-readable name of the delivered event type. */
    readonly eventName = computed(() => this.webhookSvc.eventName(this.delivery()?.eventType));

    /** The sent payload, pretty-printed for reading. Falls back to the raw text if it isn't valid JSON. */
    readonly payload = computed(() => {
        const p = this.delivery()?.payload;
        if (!p) {
            return '';
        }
        try {
            return JSON.stringify(JSON.parse(p), undefined, 4);
        } catch {
            return p;
        }
    });

    readonly Paths = Paths;
    readonly redelivering = processingStatus();

    // Icons
    readonly faArrowLeft  = faArrowLeft;
    readonly faPaperPlane = faPaperPlane;

    /**
     * Queue the stored payload for delivery again, as a new delivery, and navigate to it.
     */
    redeliver() {
        const dl = this.delivery();
        if (dl) {
            this.api.domainWebhookRedeliver(dl.id!)
                .pipe(this.redelivering.processing())
                .subscribe(r => {
                    // Add a success toast
                    this.toastSvc.success({messageId: 'webhook-delivery-queued', keepOnRouteChange: true});

                    // Navigate to the newly queued delivery
                    this.router.navigate(
                        [Paths.manage.domains, this.domain()!.id, 'webhooks', dl.webhookId, 'deliveries', r.delivery!.id]);
                });
        }
    }
}
