import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FieldTree, form, FormField, FormRoot, maxLength, validate } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiGeneralService, DomainWebhook } from '../../../../../../generated-api';
import { Paths } from '../../../../../_utils/consts';
import { Schemas } from '../../../../../_utils/schemas';
import { ConfigService } from '../../../../../_services/config.service';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { WebhookService } from '../../../_services/webhook.service';
import { processingStatus } from '../../../../../_utils/processing-status';
import { resValue } from '../../../../../_utils/resource';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { SubmitFormDirective } from '../../../../tools/_directives/submit-form.directive';
import { ValidationErrorsDirective } from '../../../../tools/validation-errors/validation-errors.directive';
import { InfoIconComponent } from '../../../../tools/info-icon/info-icon.component';
import { WebhookEventNamePipe } from '../../../_pipes/webhook-event-name.pipe';
import { NoticeOutletComponent } from '../../../../tools/notice-outlet/notice-outlet.component';

/** Data model of the webhook edit form. */
interface DomainWebhookEditModel {
    /** Target URL the event payload is POSTed to. */
    url: string;
    /** Optional label. */
    name: string;
    /** Whether deliveries are attempted. */
    isEnabled: boolean;
    /** Subscription state of every known event type, by event type ID. */
    events: Record<string, boolean>;
}

@Component({
    selector: 'app-domain-webhook-edit',
    templateUrl: './domain-webhook-edit.component.html',
    imports: [
        FormField,
        FormRoot,
        InfoIconComponent,
        RouterLink,
        SpinnerDirective,
        SubmitFormDirective,
        ValidationErrorsDirective,
        WebhookEventNamePipe,
        NoticeOutletComponent,
    ],
})
export class DomainWebhookEditComponent {

    private readonly route             = inject(ActivatedRoute);
    private readonly router            = inject(Router);
    private readonly api               = inject(ApiGeneralService);
    private readonly configSvc         = inject(ConfigService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);
    private readonly webhookSvc        = inject(WebhookService);

    /** ID of the webhook to edit. Absent when a new one is being created. */
    readonly id = input<string>();

    /** Whether the page is about creating a new webhook (rather than editing an existing one). */
    readonly isNew = !!this.route.snapshot.data.new;

    /** Event types a webhook can subscribe to. */
    readonly eventTypes = this.webhookSvc.eventTypes;

    /** Resource of the webhook being edited. */
    readonly rsWebhook = rxResource({
        params: () => this.isNew || !this.id() ? undefined : {id: this.id()!},
        stream: ({params}) => this.api.domainWebhookGet(params.id),
    });

    /** The webhook being edited, if any. */
    readonly webhook = computed<DomainWebhook | undefined>(() => resValue(this.rsWebhook)?.webhook);

    readonly saving = processingStatus();

    /** Whether the form is still waiting for the data it needs. */
    readonly loading = computed(() => this.rsWebhook.isLoading() || this.webhookSvc.eventTypesLoading());

    readonly webhookEditModel = linkedSignal<DomainWebhookEditModel>(() => {
        const w = this.webhook();

        // Start with every known event type unsubscribed, then switch on those the webhook is subscribed to. A new
        // webhook subscribes to nothing until the user picks: silently subscribing to everything would make the next
        // added event type start firing behind the user's back
        const events = this.eventTypes().reduce(
            (rec, et) => {
                rec[et.id!] = !!w?.events?.includes(et.id!);
                return rec;
            },
            {} as Record<string, boolean>);

        return {
            url:       w?.url ?? '',
            name:      w?.name ?? '',
            isEnabled: w?.isEnabled ?? true,
            events,
        };
    });

    readonly webhookEditForm = form(
        this.webhookEditModel,
        path => {
            // Target URL
            Schemas.webhookUrl(path.url, !this.configSvc.staticConfig.webhooksAllowInsecure);

            // Label
            maxLength(path.name, 255);

            // A webhook subscribed to nothing would never fire
            validate(
                path.events,
                ({value}) => Object.values(value()).some(Boolean) ?
                    null :
                    {kind: 'events', message: $localize`Please select at least one event.`});
        },
        {submission: {action: f => this.submit(f)}});

    readonly Paths = Paths;

    /**
     * Return the form field tree for the subscription switch of the event type with the given ID.
     * @param id ID of the event type.
     */
    eventTreeFor(id: string): FieldTree<boolean> {
        return this.webhookEditForm.events[id];
    }

    /**
     * Return an HTML-safe element ID for the event type with the given ID.
     * @param id ID of the event type.
     */
    htmlIdFor(id: string): string {
        return 'event-' + id.replaceAll('.', '-');
    }

    async submit(form: FieldTree<DomainWebhookEditModel>) {
        const vals = form().value();
        const dto: DomainWebhook = {
            url:       vals.url,
            name:      vals.name,
            isEnabled: vals.isEnabled,
            events:    Object.entries(vals.events).filter(([, on]) => on).map(([id]) => id),
        };

        // Register a new webhook, or update the existing one
        const domainId = this.domainSelectorSvc.domain()!.id!;
        let webhookId: string;
        let secret: string | undefined;
        if (this.isNew) {
            const r = await this.saving.runAsync(this.api.domainWebhookNew(domainId, dto), {done: 'data-saved'});
            webhookId = r.webhook!.id!;

            // This is the only time the generated secret is disclosed, so it's handed over to the properties page
            secret = r.secret;
        } else {
            webhookId = this.webhook()!.id!;
            await this.saving.runAsync(this.api.domainWebhookUpdate(webhookId, dto), {done: 'data-saved'});
        }

        // Go to the webhook's properties after the tick, unless the user has already moved on. A new webhook's secret
        // is disclosed only once, on that page, so then it's worth taking the user there regardless
        if (await this.saving.afterDone() || secret) {
            await this.router.navigate(
                [Paths.manage.domains, domainId, 'webhooks', webhookId],
                {state: {webhookSecret: secret}});
        }
    }
}
