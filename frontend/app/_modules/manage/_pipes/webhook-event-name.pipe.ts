import { Pipe, PipeTransform } from '@angular/core';

/**
 * Resolves the description key of a webhook event type, as served by the backend event type registry, into a
 * human-readable name.
 */
@Pipe({
    name: 'webhookEventName',
})
export class WebhookEventNamePipe implements PipeTransform {

    private static NAMES: Record<string, string> = {
        'webhookEvent.ping':           $localize`Test delivery`,
        'webhookEvent.commentCreated': $localize`Comment is created`,
    };

    transform(key: string | null | undefined): string {
        return key ? (WebhookEventNamePipe.NAMES[key] || `[${key}]`) : '';
    }
}
