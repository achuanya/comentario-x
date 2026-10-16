import { Component, computed, inject } from '@angular/core';
import { ApiGeneralService } from '../../../../../generated-api';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { DomainBadgeComponent } from '../../badges/domain-badge/domain-badge.component';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../../audit/audit-entry-list/audit-entry-list.component';

/**
 * The audit log of the selected domain, for its owners and superusers.
 */
@Component({
    selector: 'app-domain-audit',
    templateUrl: './domain-audit.component.html',
    imports: [
        AuditEntryListComponent,
        DomainBadgeComponent,
        NoticeOutletComponent,
    ],
})
export class DomainAuditComponent {

    private readonly api               = inject(ApiGeneralService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);

    /** Source of the selected domain's entries, if there's a domain. */
    readonly source = computed<AuditEntrySource | undefined>(() => {
        const id = this.domainSelectorSvc.domain()?.id;
        return id ? (before => this.api.domainAuditList(id, before)) : undefined;
    });
}
