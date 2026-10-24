import { Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { disabled, form, FormField } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faBan, faCalendarXmark, faEdit, faLockOpen, faPuzzlePiece, faTags, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, Domain, UserSession } from '../../../../../generated-api';
import { processingStatus } from '../../../../_utils/processing-status';
import { Paths } from '../../../../_utils/consts';
import { Utils } from '../../../../_utils/utils';
import { ConfigService } from '../../../../_services/config.service';
import { NoticeService } from '../../../../_services/notice.service';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { ConfirmDirective } from '../../../tools/_directives/confirm.directive';
import { UserDetailsComponent } from '../user-details/user-details.component';
import { AttributeTableComponent } from '../../attribute-table/attribute-table.component';
import { DomainUserRoleBadgeComponent } from '../../badges/domain-user-role-badge/domain-user-role-badge.component';
import { ListFooterComponent } from '../../../tools/list-footer/list-footer.component';
import { DatetimePipe } from '../../_pipes/datetime.pipe';
import { NoDataComponent } from '../../../tools/no-data/no-data.component';
import { PrincipalService } from '../../../../_services/principal.service';
import { paged, resValue } from '../../../../_utils/resource';
import { NoticeComponent } from '../../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../../audit/audit-entry-list/audit-entry-list.component';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';

interface WipeCommentsData {
    /** Whether to mark all comments as deleted. */
    deleteComments: boolean;
    /** Whether to definitively delete all comments. */
    purgeComments: boolean;
}

@Component({
    selector: 'app-user-properties',
    templateUrl: './user-properties.component.html',
    imports: [
        SpinnerDirective,
        FaIconComponent,
        ConfirmDirective,
        UserDetailsComponent,
        AttributeTableComponent,
        RouterLink,
        DomainUserRoleBadgeComponent,
        ListFooterComponent,
        NoticeComponent,
        DatetimePipe,
        NoDataComponent,
        FormField,
        FormField,
        NoticeOutletComponent,
        AuditEntryListComponent,
        PluginPlugComponent,
    ],
})
export class UserPropertiesComponent {

    private readonly router    = inject(Router);
    private readonly api       = inject(ApiGeneralService);
    private readonly configSvc = inject(ConfigService);
    private readonly noticeSvc = inject(NoticeService);

    private readonly principal = inject(PrincipalService).principal;

    /** ID of the user to display properties for. */
    readonly id = input<string>();

    /** Resource for the user in question. */
    readonly rsUser = rxResource({
        params: () => this.id() ? {id: this.id()!} : undefined,
        stream: ({params}) => this.api.userGet(params.id),
    });

    /** User in question, whose properties are displayed. */
    readonly user = computed(() => resValue(this.rsUser)?.user);

    /** Selected user's attributes. */
    readonly userAttrs = computed(() => Utils.sortByKey(resValue(this.rsUser)?.attributes as Record<string, string> | undefined));

    /** Domain users for the selected user. */
    readonly domainUsers = computed(() => resValue(this.rsUser)?.domainUsers);

    /** Domains of domainUsers. */
    readonly domains = computed<Map<string, Domain>>(() => new Map<string, Domain>(resValue(this.rsUser)?.domains?.map(d => [d.id!, d])));

    /** Source of the latest audit entries about the user. Starts anew whenever the user is reloaded. */
    readonly auditSource = computed<AuditEntrySource | undefined>(() => {
        const id = this.user()?.id;
        return id ?
            (before => this.api.auditList(undefined, undefined, undefined, 'user', id, undefined, undefined, undefined, undefined, undefined, before)) :
            undefined;
    });

    private readonly pluginSvc = inject(PluginService);

    /** UI plugs destined for the user details. */
    readonly detailsPlugs = this.pluginSvc.uiPlugsForLocation('user.details');

    /** Plugin pages of the user to offer a button for: those with a label to put on it. */
    readonly pagePlugs = this.pluginSvc.uiPlugsForLocation('user.page')?.filter(p => p.label && p.path);

    /** Whether the user is the currently authenticated principal. */
    readonly isSelf = computed(() => this.id() && this.id() === this.principal()?.id);

    readonly Paths = Paths;

    readonly unlocking        = processingStatus();
    readonly banning          = processingStatus();
    readonly deleting         = processingStatus();
    readonly expiringSessions = processingStatus();

    /** Model for the Ban user and the Delete user confirmation dialogs. */
    readonly wipeCommentsModel = signal<WipeCommentsData>({deleteComments: false, purgeComments: false});

    /** Form for the Ban user and the Delete user confirmation dialogs. */
    readonly wipeCommentsForm = form(
        this.wipeCommentsModel,
        path => disabled(path.purgeComments, {when: ({valueOf}) => !valueOf(path.deleteComments)}));

    // Icons
    readonly faBan           = faBan;
    readonly faCalendarXmark = faCalendarXmark;
    readonly faEdit          = faEdit;
    readonly faLockOpen      = faLockOpen;
    readonly faPuzzlePiece   = faPuzzlePiece;
    readonly faTags          = faTags;
    readonly faTrashAlt      = faTrashAlt;

    /** Last loaded session list page number. */
    private readonly sessionsPageNum = signal(1);

    /** Resource for the last requested sessions page. */
    readonly rsSessionsPage = rxResource({
        params:       () => this.id() ? {id: this.id()!, pageNum: this.sessionsPageNum()} : undefined,
        stream:       ({params}) => this.api.userSessionList(params.id, params.pageNum),
        defaultValue: [],
    });

    /** Loaded list of sessions. */
    readonly sessions = paged(this.rsSessionsPage.snapshot, this.sessionsPageNum, v => v);

    /** Whether there are more sessions to load. */
    readonly sessionsCanLoadMore = computed(() => this.configSvc.canLoadMore(resValue(this.rsSessionsPage)));

    async toggleBan() {
        const u = this.user();
        if (u) {
            const ban = !u.banned;
            const vals = this.wipeCommentsModel();
            const r = await this.banning.run(
                this.api.userBan(u.id!, {ban, deleteComments: vals.deleteComments, purgeComments: vals.purgeComments}),
                {done: () => ban && vals.deleteComments ? undefined : ban ? 'user-is-banned' : 'user-is-unbanned'});

            // Reload the user
            this.rsUser.reload();

            // Reset the form
            this.wipeCommentsModel.set({deleteComments: false, purgeComments: false});
            this.wipeCommentsForm().reset();

            // Report the number of deleted comments
            if (ban && vals.deleteComments) {
                this.noticeSvc.success({
                    messageId: 'user-is-banned',
                    details:   $localize`${r.countDeletedComments} comments have been deleted`,
                });
            }
        }
    }

    async delete() {
        const u = this.user();
        if (u) {
            const vals = this.wipeCommentsModel();
            const r = await this.deleting.run(
                this.api.userDelete(u.id!, vals),
                {done: () => vals.deleteComments ? undefined : 'user-is-deleted'});

            // Report the number of deleted comments
            if (vals.deleteComments) {
                this.noticeSvc.success({
                    messageId: 'user-is-deleted',
                    details:   $localize`${r.countDeletedComments} comments have been deleted`,
                    carryOver: true,
                });
            }

            // Navigate to the user list after the tick, unless the user has already moved on
            if (await this.deleting.afterDone()) {
                await this.router.navigate([Paths.manage.users]);
            }
        }
    }

    loadMoreSessions() {
        this.sessionsPageNum.update(i => i+1);
    }

    async expireSessions() {
        const id = this.id();
        if (id) {
            // Expire all sessions via the API
            await this.expiringSessions.run(this.api.userSessionsExpire(id));
            // Reload the session list
            this.sessionsPageNum.set(1);
            this.rsSessionsPage.reload();
        }
    }

    /**
     * Return whether the given session has expired.
     */
    isSessionExpired(us: UserSession): boolean {
        return new Date(us.expiresTime).getTime() < new Date().getTime();
    }

    /**
     * Unlock the current user.
     */
    async unlock() {
        const id = this.id();
        if (id) {
            await this.unlocking.run(this.api.userUnlock(id), {done: 'user-is-unlocked'});
            // Reload the user once the tick is over: an unlocked user has no Unlock button to show it on
            await this.unlocking.afterDone();
            this.rsUser.reload();
        }
    }
}
