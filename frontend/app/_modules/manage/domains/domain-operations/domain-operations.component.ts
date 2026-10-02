import { Component, inject, signal } from '@angular/core';
import { form, FormField, validateTree } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faAngleDown, faCalendarXmark, faCircleQuestion, faClone, faEraser, faFileExport, faFileImport, faSnowflake, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { NgbCollapseModule } from '@ng-bootstrap/ng-bootstrap';
import { Paths } from '../../../../_utils/consts';
import { ApiGeneralService } from '../../../../../generated-api';
import { NoticeService } from '../../../../_services/notice.service';
import { processingStatus } from '../../../../_utils/processing-status';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { DomainBadgeComponent } from '../../badges/domain-badge/domain-badge.component';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { ConfirmDirective } from '../../../tools/_directives/confirm.directive';
import { DomainEventService } from '../../_services/domain-event.service';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';

@Component({
    selector: 'app-domain-operations',
    templateUrl: './domain-operations.component.html',
    imports: [
        DomainBadgeComponent,
        RouterLink,
        FaIconComponent,
        SpinnerDirective,
        ConfirmDirective,
        NgbCollapseModule,
        FormField,
        NoticeOutletComponent,
    ],
})
export class DomainOperationsComponent {

    private readonly router            = inject(Router);
    private readonly noticeSvc         = inject(NoticeService);
    private readonly api               = inject(ApiGeneralService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);
    private readonly domainEventSvc    = inject(DomainEventService);

    /** The current domain/user metadata. */
    readonly domain = this.domainSelectorSvc.domain;

    isDangerZoneCollapsed = true;

    readonly freezing = processingStatus();
    readonly purging  = processingStatus();
    readonly clearing = processingStatus();
    readonly deleting = processingStatus();

    readonly Paths = Paths;

    /** Purge domain confirmation model. */
    readonly purgeConfirmationModel = signal({
        markedDeleted:      true,
        userCreatedDeleted: false,
    });

    /** Purge domain confirmation form. */
    readonly purgeConfirmationForm = form(this.purgeConfirmationModel, path => {
        validateTree(
            path,
            ({value}) => value().markedDeleted || value().userCreatedDeleted ?
                null :
                {kind: 'action-required', message: 'At least one action needs to be enabled'});
    });

    // Icons
    readonly faAngleDown      = faAngleDown;
    readonly faCalendarXmark  = faCalendarXmark;
    readonly faCircleQuestion = faCircleQuestion;
    readonly faClone          = faClone;
    readonly faEraser         = faEraser;
    readonly faFileExport     = faFileExport;
    readonly faFileImport     = faFileImport;
    readonly faSnowflake      = faSnowflake;
    readonly faTrashAlt       = faTrashAlt;

    get freezeAction(): string {
        return this.domain()?.isReadonly ? $localize`Unfreeze` : $localize`Freeze`;
    }

    async delete() {
        const domain = this.domain();
        if (domain) {
            // Run deletion with the API
            await this.deleting.runAsync(this.api.domainDelete(domain.id!), {done: 'domain-deleted'});

            // Emit a domain event right away, whether the user stays or not
            this.domainEventSvc.events.next({kind: 'delete', domain});

            // After the tick, deselect the domain and navigate to the domain list page, unless the user has already
            // moved on. Deselecting takes the page (and so the tick) away, hence it waits, too
            if (await this.deleting.afterDone()) {
                this.domainSelectorSvc.selectDomainId(undefined);
                await this.router.navigate([Paths.manage.domains]);
            }
        }
    }

    async purgeDomain() {
        const domain = this.domain();
        if (domain) {
            // Run purging with the API
            const r = await this.purging.runAsync(this.api.domainPurge(domain.id!, this.purgeConfirmationModel()));

            // Add a notice
            this.noticeSvc.success({
                messageId: 'domain-cleared',
                details:   $localize`Removed ${r.commentCount} comment(s)`,
            });
        }
    }

    async clearDomain() {
        const domain = this.domain();
        if (domain) {
            // Run cleaning with the API
            await this.clearing.runAsync(this.api.domainClear(domain.id!), {done: 'domain-cleared'});

            // Reload the domain to reflect updated counters
            this.domainSelectorSvc.reload();
        }
    }

    async toggleFrozen() {
        const domain = this.domain();
        if (domain) {
            // Run toggle with the API
            await this.freezing.runAsync(
                this.api.domainReadonly(domain.id!, {readonly: !domain.isReadonly}),
                {done: 'data-saved'});

            // Reload the details
            this.domainSelectorSvc.reload();
        }
    }
}
