import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DecimalPipe } from '@angular/common';
import { DomainWebhook } from '../../../../../../generated-api';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { WebhookService } from '../../../_services/webhook.service';
import { Paths } from '../../../../../_utils/consts';
import { CheckmarkComponent } from '../../../../tools/checkmark/checkmark.component';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';
import { DomainWebhookHealthComponent } from '../domain-webhook-health/domain-webhook-health.component';

@Component({
    selector: 'app-domain-webhook-details',
    templateUrl: './domain-webhook-details.component.html',
    imports: [
        CheckmarkComponent,
        DatetimePipe,
        DecimalPipe,
        DomainWebhookHealthComponent,
        RouterLink,
    ],
})
export class DomainWebhookDetailsComponent {

    private readonly webhookSvc = inject(WebhookService);

    /** The webhook in question. */
    readonly webhook = input<DomainWebhook>();

    /** The current domain signal. */
    readonly domain = inject(DomainSelectorService).domain;

    /** Human-readable names of the event types the webhook is subscribed to. */
    readonly eventNames = computed(() => (this.webhook()?.events ?? []).map(e => this.webhookSvc.eventName(e)));

    readonly Paths = Paths;
}
