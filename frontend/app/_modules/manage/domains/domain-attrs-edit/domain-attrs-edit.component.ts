import { Component, computed, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ApiGeneralService, AttrEditRequest } from '../../../../../generated-api';
import { Paths } from '../../../../_utils/consts';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { DomainEventService } from '../../_services/domain-event.service';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { NoticeComponent } from '../../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { DomainBadgeComponent } from '../../badges/domain-badge/domain-badge.component';
import { AttributeEditComponent } from '../../attribute-edit/attribute-edit.component';

/**
 * Page for a superuser's direct edit of the current domain's attributes.
 */
@Component({
    selector: 'app-domain-attrs-edit',
    templateUrl: './domain-attrs-edit.component.html',
    imports: [
        SpinnerDirective,
        NoticeComponent,
        NoticeOutletComponent,
        DomainBadgeComponent,
        AttributeEditComponent,
    ],
})
export class DomainAttrsEditComponent {

    private readonly router            = inject(Router);
    private readonly api               = inject(ApiGeneralService);
    private readonly domainEventSvc    = inject(DomainEventService);
    private readonly domainSelectorSvc = inject(DomainSelectorService);

    /** Domain/user metadata. */
    readonly domainMeta = this.domainSelectorSvc.domainMeta;

    readonly domainLoading = this.domainSelectorSvc.domainLoading;

    /** ID of the current domain. */
    readonly domainId = computed(() => this.domainMeta().domain?.id);

    /** Function applying the edit. */
    readonly update = (req: AttrEditRequest) => this.api.domainAttrsUpdate(this.domainId()!, req);

    /**
     * Go back to the domain's properties once the edit has been applied, letting everyone interested know the domain
     * has changed.
     */
    async updated() {
        const domain = this.domainMeta().domain;
        this.domainSelectorSvc.reload();
        if (domain) {
            this.domainEventSvc.events.next({kind: 'update', domain});
        }
        await this.router.navigate([Paths.manage.domains, this.domainId()]);
    }
}
