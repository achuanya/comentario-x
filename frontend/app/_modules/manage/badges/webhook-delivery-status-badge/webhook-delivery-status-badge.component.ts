import { Component, computed, input } from '@angular/core';
import { WebhookDeliveryStatus } from '../../../../../generated-api';

@Component({
    selector: 'app-webhook-delivery-status-badge',
    template: '',
    host: {
        '[class]':     'classes()',
        '[innerText]': 'innerText()',
    },
})
export class WebhookDeliveryStatusBadgeComponent {

    /** Status of the delivery in question. */
    readonly status = input<WebhookDeliveryStatus>();

    /** Badge classes. */
    readonly classes = computed<string>(() => {
        const s = this.status();
        return s ? WebhookDeliveryStatusBadgeComponent.CLASS_MAP[s] : '';
    });

    /** Badge text. */
    readonly innerText = computed<string>(() => {
        const s = this.status();
        return s ? WebhookDeliveryStatusBadgeComponent.TEXT_MAP[s] : '';
    });

    static readonly TEXT_MAP: Record<WebhookDeliveryStatus, string> = {
        pending: $localize`Pending`,
        sending: $localize`Sending`,
        success: $localize`Delivered`,
        failed:  $localize`Failed`,
        dropped: $localize`Dropped`,
    };
    static readonly CLASS_MAP: Record<WebhookDeliveryStatus, string> = {
        pending: 'badge bg-secondary text-light',
        sending: 'badge bg-info text-light',
        success: 'badge bg-success text-light',
        failed:  'badge bg-danger text-light',
        dropped: 'badge bg-warning text-light',
    };
}
