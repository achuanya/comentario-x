import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { UntilDestroy } from '@ngneat/until-destroy';
import { disabled, form, FormField } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faEdit, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, DomainUser, User } from '../../../../../../generated-api';
import { DomainSelectorService } from '../../../_services/domain-selector.service';
import { processingStatus } from '../../../../../_utils/processing-status';
import { Paths } from '../../../../../_utils/consts';
import { SpinnerDirective } from '../../../../tools/_directives/spinner.directive';
import { ConfirmDirective } from '../../../../tools/_directives/confirm.directive';
import { DomainUserRoleBadgeComponent } from '../../../badges/domain-user-role-badge/domain-user-role-badge.component';
import { CheckmarkComponent } from '../../../../tools/checkmark/checkmark.component';
import { DatetimePipe } from '../../../_pipes/datetime.pipe';
import { UserDetailsComponent } from '../../../users/user-details/user-details.component';
import { CommentListComponent } from '../../comments/comment-list/comment-list.component';
import { NoDataComponent } from '../../../../tools/no-data/no-data.component';
import { PrincipalService } from '../../../../../_services/principal.service';
import { NoticeService } from '../../../../../_services/notice.service';
import { NoticeOutletComponent } from '../../../../tools/notice-outlet/notice-outlet.component';
import { resValue } from '../../../../../_utils/resource';

interface WipeCommentsData {
    /** Whether to mark all user's comments in the domain as deleted. */
    deleteComments: boolean;
    /** Whether to definitively delete all user's comments in the domain. */
    purgeComments: boolean;
}

@UntilDestroy()
@Component({
    selector: 'app-domain-user-properties',
    templateUrl: './domain-user-properties.component.html',
    imports: [
        SpinnerDirective,
        ConfirmDirective,
        FaIconComponent,
        DomainUserRoleBadgeComponent,
        CheckmarkComponent,
        DatetimePipe,
        UserDetailsComponent,
        CommentListComponent,
        NoDataComponent,
        RouterLink,
        FormField,
        NoticeOutletComponent,
    ],
})
export class DomainUserPropertiesComponent {

    private readonly router    = inject(Router);
    private readonly api       = inject(ApiGeneralService);
    private readonly noticeSvc = inject(NoticeService);

    /** ID of the domain user to display properties for. */
    readonly id = input<string>();

    /** The current domain/user metadata. */
    readonly domainMeta = inject(DomainSelectorService).domainMeta;

    /** Currently authenticated principal. */
    readonly principal = inject(PrincipalService).principal;

    /** Current User/DomainUser resource. */
    readonly rsUserDomainUser = rxResource({
        params: () => {
            const id = this.id();
            const domainId = this.domainMeta().domain?.id;
            return id && domainId ? {id, domainId} : undefined;
        },
        stream: ({params}) => this.api.domainUserGet(params.id, params.domainId),
    });

    /** The domain user in question. */
    readonly domainUser = computed<DomainUser | undefined>(() => resValue(this.rsUserDomainUser)?.domainUser);

    /** The user that corresponds to domainUser. */
    readonly user = computed<User | undefined>(() => resValue(this.rsUserDomainUser)?.user);

    /** Whether the currently authenticated principal is a superuser. */
    readonly isSuperuser = computed<boolean>(() => !!this.principal()?.isSuperuser);

    /** Whether the domain user in question is the currently authenticated principal. */
    readonly isSelf = computed<boolean>(() => this.domainUser()?.userId === this.principal()?.id);

    /** Whether the Delete domain user button is to be disabled. */
    readonly deleteDisabled = computed<boolean>(() => !!this.user()?.systemAccount || (this.isSelf() && !this.isSuperuser()));

    readonly Paths = Paths;
    readonly deleting = processingStatus();

    /** Model for the Delete domain user confirmation dialog. */
    readonly wipeCommentsModel = signal<WipeCommentsData>({deleteComments: false, purgeComments: false});

    /** Form for the Delete domain user confirmation dialog. */
    readonly wipeCommentsForm = form(
        this.wipeCommentsModel,
        path => disabled(path.purgeComments, {when: ({valueOf}) => !valueOf(path.deleteComments)}));

    // Icons
    readonly faEdit     = faEdit;
    readonly faTrashAlt = faTrashAlt;

    /**
     * Delete the domain user, unlinking them from the domain.
     */
    async delete() {
        const du = this.domainUser();
        if (du) {
            // Delete the domain user record via the API
            const vals = this.wipeCommentsModel();
            const r = await this.deleting.runAsync(
                this.api.domainUserDelete(du.userId, {domainId: du.domainId, ...vals}),
                {done: () => vals.deleteComments ? undefined : 'domain-user-deleted'});

            // Report the number of deleted comments, if deletion was requested
            if (vals.deleteComments) {
                this.noticeSvc.success({
                    messageId: 'domain-user-deleted',
                    details:   $localize`${r.countDeletedComments} comments have been deleted`,
                    carryOver: true,
                });
            }

            // Navigate to the domain user list after the tick, unless the user has already moved on
            if (await this.deleting.afterDone()) {
                await this.router.navigate([Paths.manage.domains, du.domainId, 'users']);
            }
        }
    }
}
