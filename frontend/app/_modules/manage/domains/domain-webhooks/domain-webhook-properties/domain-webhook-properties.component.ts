import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faArrowLeft, faEdit, faPaperPlane, faRotate, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { Highlight } from 'ngx-highlightjs';
import { ApiGeneralService, WebhookTestResult } from '../../../../../../generated-api';
import { Paths } from '../../../../../_utils/consts';
import { processingStatus } from '../../../../../_utils/processing-status';
import { resValue } from '../../../../../_utils/resource';
import { WebhookService } from '../../../_services/webhook.service';
import { ConfirmDirective } from '../../../../tools/_directives/confirm.directive';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { DomainWebhookDetailsComponent } from '../domain-webhook-details/domain-webhook-details.component';
import { DomainWebhookSecretComponent } from '../domain-webhook-secret/domain-webhook-secret.component';
import { WebhookDeliveryListComponent } from '../webhook-delivery-list/webhook-delivery-list.component';
import { NoticeComponent } from '../../../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../../../tools/notice-outlet/notice-outlet.component';

@Component({
    selector: 'app-domain-webhook-properties',
    templateUrl: './domain-webhook-properties.component.html',
    imports: [
        ConfirmDirective,
        DomainWebhookDetailsComponent,
        DomainWebhookSecretComponent,
        FaIconComponent,
        NoDataComponent,
        RouterLink,
        SpinnerDirective,
        WebhookDeliveryListComponent,
        Highlight,
        NoticeComponent,
        NoticeOutletComponent,
    ],
})
export class DomainWebhookPropertiesComponent {

    private readonly router     = inject(Router);
    private readonly api        = inject(ApiGeneralService);
    private readonly webhookSvc = inject(WebhookService);

    /** ID of the webhook to display properties for. */
    readonly id = input<string>();

    /** Whether webhooks are enabled on this instance. */
    readonly webhooksEnabled = this.webhookSvc.enabled;

    /** Resource of the webhook in question. */
    readonly rsWebhook = rxResource({
        params: () => this.id() ? {id: this.id()!} : undefined,
        stream: ({params}) => this.api.domainWebhookGet(params.id),
    });

    /** The webhook in question. */
    readonly webhook = computed(() => resValue(this.rsWebhook)?.webhook);

    /**
     * Freshly generated signing secret, shown exactly once. It's either handed over by the edit page right after the
     * webhook was created, or produced by a rotation on this page.
     */
    readonly secret = signal<string | undefined>(this.router.currentNavigation()?.extras.state?.webhookSecret);

    /** Outcome of the last test delivery, if any. */
    readonly testResult = signal<WebhookTestResult | undefined>(undefined);

    readonly Paths = Paths;
    readonly deleting = processingStatus();
    readonly rotating = processingStatus();
    readonly testing  = processingStatus();

    // Icons
    readonly faArrowLeft  = faArrowLeft;
    readonly faEdit       = faEdit;
    readonly faPaperPlane = faPaperPlane;
    readonly faRotate     = faRotate;
    readonly faTrashAlt   = faTrashAlt;

    /**
     * Deliver a 'ping' event to the endpoint and report the outcome inline.
     */
    async test() {
        const id = this.id();
        if (id) {
            this.testResult.set(undefined);
            const r = await this.testing.runAsync(this.api.domainWebhookTest(id));
            this.testResult.set(r.result);
        }
    }

    /**
     * Generate a new signing secret, invalidating the previous one.
     */
    async rotateSecret() {
        const id = this.id();
        if (id) {
            const r = await this.rotating.runAsync(this.api.domainWebhookSecretNew(id));
            this.secret.set(r.secret);
            this.rsWebhook.reload();
        }
    }

    async delete() {
        const w = this.webhook();
        if (w) {
            // Delete the webhook via the API
            await this.deleting.runAsync(this.api.domainWebhookDelete(w.id!), {done: 'domain-webhook-deleted'});
            // Go back to the webhook list after the tick, unless the user has already moved on
            if (await this.deleting.afterDone()) {
                await this.router.navigate([Paths.manage.domains, w.domainId, 'webhooks']);
            }
        }
    }
}
