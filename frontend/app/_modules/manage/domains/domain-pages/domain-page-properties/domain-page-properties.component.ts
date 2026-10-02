import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faBoxesPacking, faEdit, faRotate, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, DomainPage } from '../../../../../../generated-api';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { Paths } from '../../../../../_utils/consts';
import { processingStatus } from '../../../../../_utils/processing-status';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { CommentListComponent } from '../../comments/comment-list/comment-list.component';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { ConfirmDirective } from '../../../../tools/_directives/confirm.directive';
import { DomainPageDetailsComponent } from '../domain-page-details/domain-page-details.component';
import { NoticeOutletComponent } from '../../../../tools/notice-outlet/notice-outlet.component';
import { resValue } from '../../../../../_utils/resource';

@Component({
    selector: 'app-domain-page-properties',
    templateUrl: './domain-page-properties.component.html',
    imports: [
        SpinnerDirective,
        FaIconComponent,
        RouterLink,
        CommentListComponent,
        NoDataComponent,
        ConfirmDirective,
        DomainPageDetailsComponent,
        NoticeOutletComponent,
    ],
})
export class DomainPagePropertiesComponent {

    private readonly router   = inject(Router);
    private readonly api      = inject(ApiGeneralService);

    /** ID of the domain page to display properties for. */
    readonly id = input<string>();

    /** The current domain/user metadata. */
    readonly domainMeta = inject(DomainSelectorService).domainMeta;

    readonly Paths = Paths;
    readonly deleting      = processingStatus();
    readonly updatingTitle = processingStatus();

    /** Current domain page resource. */
    readonly rsPage = rxResource({
        params: () => this.id() ? {id: this.id()!} : undefined,
        stream: ({params}) => this.api.domainPageGet(params.id),
    });

    /** Current domain page. */
    readonly page = computed<DomainPage | undefined>(() => resValue(this.rsPage)?.page);

    // Icons
    readonly faBoxesPacking = faBoxesPacking;
    readonly faEdit         = faEdit;
    readonly faRotate       = faRotate;
    readonly faTrashAlt     = faTrashAlt;

    async updateTitle() {
        const id = this.id();
        if (id) {
            const r = await this.updatingTitle.runAsync(
                this.api.domainPageUpdateTitle(id),
                {done: d => d?.changed ? 'data-updated' : 'no-change'});

            // Reload on changes
            if (r.changed) {
                this.rsPage.reload();
            }
        }
    }

    async delete() {
        const page = this.page();
        if (page?.id) {
            // Delete the page via the API
            await this.deleting.runAsync(this.api.domainPageDelete(page.id), {done: 'domain-page-deleted'});

            // Go back to the page list after the tick, unless the user has already moved on
            if (await this.deleting.afterDone()) {
                await this.router.navigate([Paths.manage.domains, page.domainId, 'pages']);
            }
        }
    }
}
