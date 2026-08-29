import { Pipe, PipeTransform } from '@angular/core';

/**
 * Resolves the description key of a webhook event type, as served by the backend event type registry, into a
 * human-readable name.
 */
@Pipe({
    name: 'webhookEventName',
})
export class WebhookEventNamePipe implements PipeTransform {

    static readonly NAMES: Record<string, string> = {
        'webhookEvent.ping':            $localize`Test delivery`,
        'webhookEvent.commentCreated':  $localize`Comment is created`,
        'webhookEvent.commentUpdated':  $localize`Comment is updated`,
        'webhookEvent.commentDeleted':  $localize`Comment is deleted`,
        'webhookEvent.commentApproved': $localize`Comment is approved`,
        'webhookEvent.commentRejected': $localize`Comment is rejected`,
    };

    /**
     * Resolve the given description key into a human-readable name.
     * @param key Description key to resolve.
     */
    static nameOf(key: string | null | undefined): string {
        return key ? (WebhookEventNamePipe.NAMES[key] || `[${key}]`) : '';
    }

    transform(key: string | null | undefined): string {
        return WebhookEventNamePipe.nameOf(key);
    }
}
