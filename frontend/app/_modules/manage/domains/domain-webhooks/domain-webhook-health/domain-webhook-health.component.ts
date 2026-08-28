import { Component, computed, input } from '@angular/core';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faCircle } from '@fortawesome/free-solid-svg-icons';
import { DomainWebhook } from '../../../../../../generated-api';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';

/**
 * Health of a webhook, derived from its delivery statistics. This is the column people come to the webhook list for,
 * so it's a component of its own, shared by the list and the properties page.
 */
export type WebhookHealth =
    /** Automatically switched off after too much failing. */
    'disabled' |
    /** Switched off by the user. */
    'off' |
    /** Currently failing, but not (yet) switched off. */
    'failing' |
    /** Delivering successfully. */
    'ok' |
    /** Enabled, but nothing has been delivered yet. */
    'idle';

@Component({
    selector: 'app-domain-webhook-health',
    templateUrl: './domain-webhook-health.component.html',
    imports: [
        FaIconComponent,
        DatetimePipe,
    ],
})
export class DomainWebhookHealthComponent {

    /** The webhook in question. */
    readonly webhook = input<DomainWebhook>();

    /** Whether to also display the details (last success time, failure streak, disable reason). */
    readonly withDetails = input(true);

    /** Health of the webhook. */
    readonly health = computed<WebhookHealth | undefined>(() => {
        const w = this.webhook();
        if (!w) {
            return undefined;
        }

        // An auto-disabled webhook always carries a reason it was switched off for
        if (w.disabledReason) {
            return 'disabled';
        }
        if (!w.isEnabled) {
            return 'off';
        }
        if (w.countFailStreak) {
            return 'failing';
        }
        return DatetimePipe.hasValue(w.lastSuccessTime) ? 'ok' : 'idle';
    });

    // Icons
    readonly faCircle = faCircle;
}
