import { computed, inject, Service } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ApiGeneralService } from '../../../../generated-api';
import { ConfigService } from '../../../_services/config.service';
import { InstanceConfigItemKey } from '../../../_models/config';
import { resValue } from '../../../_utils/resource';
import { WebhookEventNamePipe } from '../_pipes/webhook-event-name.pipe';

@Service()
export class WebhookService {

    private readonly api       = inject(ApiGeneralService);
    private readonly configSvc = inject(ConfigService);

    /**
     * Whether webhooks are available on this instance. The feature has two switches: a static one that can only be
     * flipped by restarting the server, and a dynamic one the superuser can flip in the UI. Both have to be on.
     */
    readonly enabled = computed<boolean>(() =>
        this.configSvc.staticConfig.webhooksEnabled &&
        !!this.configSvc.dynamicConfig().get(InstanceConfigItemKey.integrationsWebhooksEnabled)?.val);

    /** Resource for the registry of event types a webhook can subscribe to. */
    private readonly rsEventTypes = rxResource({stream: () => this.api.configWebhookEventsGet()});

    /** Event types a webhook can subscribe to, in a stable order. */
    readonly eventTypes = computed(() => resValue(this.rsEventTypes)?.eventTypes ?? []);

    /** Whether the event type registry is being loaded. */
    readonly eventTypesLoading = this.rsEventTypes.isLoading;

    /** Registry entries mapped by event type ID. */
    private readonly eventTypesById = computed(() => new Map(this.eventTypes().map(m => [m.id!, m])));

    /**
     * Resolve the given event type ID into a human-readable name, falling back to the raw ID for a type this client
     * doesn't know about (which can happen when the server is newer than the frontend).
     * @param id ID of the event type, such as 'comment.created'.
     */
    eventName(id: string | null | undefined): string {
        if (!id) {
            return '';
        }
        const key = this.eventTypesById().get(id)?.descriptionKey;
        return key ? WebhookEventNamePipe.nameOf(key) : id;
    }
}
