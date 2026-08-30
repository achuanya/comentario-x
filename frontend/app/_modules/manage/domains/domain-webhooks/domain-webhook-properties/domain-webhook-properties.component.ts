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
import { ToastService } from '../../../../../_services/toast.service';
import { WebhookService } from '../../../_services/webhook.service';
import { ConfirmDirective } from '../../../../tools/_directives/confirm.directive';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { DomainWebhookDetailsComponent } from '../domain-webhook-details/domain-webhook-details.component';
import { DomainWebhookSecretComponent } from '../domain-webhook-secret/domain-webhook-secret.component';
import { WebhookDeliveryListComponent } from '../webhook-delivery-list/webhook-delivery-list.component';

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
    ],
})
export class DomainWebhookPropertiesComponent {

    private readonly router     = inject(Router);
    private readonly api        = inject(ApiGeneralService);
    private readonly toastSvc   = inject(ToastService);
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
    readonly secret = signal<string | undefined>(this.router.getCurrentNavigation()?.extras.state?.webhookSecret);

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
    test() {
        const id = this.id();
        if (id) {
            this.testResult.set(undefined);
            this.api.domainWebhookTest(id)
                .pipe(this.testing.processing())
                .subscribe(r => this.testResult.set(r.result));
        }
    }

    /**
     * Generate a new signing secret, invalidating the previous one.
     */
    rotateSecret() {
        const id = this.id();
        if (id) {
            this.api.domainWebhookSecretNew(id)
                .pipe(this.rotating.processing())
                .subscribe(r => {
                    this.secret.set(r.secret);
                    this.rsWebhook.reload();
                });
        }
    }

    delete() {
        const w = this.webhook();
        if (w) {
            this.api.domainWebhookDelete(w.id!)
                .pipe(this.deleting.processing())
                .subscribe(() => {
                    // Add a success toast
                    this.toastSvc.success({messageId: 'domain-webhook-deleted', keepOnRouteChange: true});

                    // Go back to the webhook list
                    this.router.navigate([Paths.manage.domains, w.domainId, 'webhooks']);
                });
        }
    }
}
