import { Component, input } from '@angular/core';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faCopy, faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { CopyTextDirective } from '../../../../tools/_directives/copy-text.directive';

/**
 * Panel displaying a freshly generated webhook signing secret. The secret is disclosed by the API exactly once, so the
 * panel makes a point of saying so.
 */
@Component({
    selector: 'app-domain-webhook-secret',
    templateUrl: './domain-webhook-secret.component.html',
    imports: [
        CopyTextDirective,
        FaIconComponent,
        NgbTooltipModule,
    ],
})
export class DomainWebhookSecretComponent {

    /** The generated signing secret. */
    readonly secret = input.required<string>();

    // Icons
    readonly faCopy                = faCopy;
    readonly faExclamationTriangle = faExclamationTriangle;
}
