import { Component, computed, inject } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { Paths } from '../_utils/consts';
import { DocsService } from '../_services/docs.service';
import { PluginService } from '../_modules/plugin/_services/plugin.service';
import { UserAvatarComponent } from '../_modules/tools/user-avatar/user-avatar.component';
import { PrincipalService } from '../_services/principal.service';
import { NoticeService } from '../_services/notice.service';
import { NoticeSeverity } from '../_models/notice';
import { InstanceBadgeComponent } from '../_modules/tools/instance-badge/instance-badge.component';

@Component({
    selector: 'app-navbar',
    templateUrl: './navbar.component.html',
    styleUrls: ['./navbar.component.scss'],
    imports: [
        RouterLinkActive,
        RouterLink,
        UserAvatarComponent,
        NgOptimizedImage,
        InstanceBadgeComponent,
    ],
})
export class NavbarComponent {

    readonly principalSvc = inject(PrincipalService);
    readonly docsSvc      = inject(DocsService);

    readonly Paths = Paths;

    /** Badge class by the severity of the most important notice. Hints aren't counted, so they have none. */
    static readonly BadgeClass: Record<Exclude<NoticeSeverity, 'hint'>, string> = {
        info:    'text-bg-info',
        success: 'text-bg-success',
        warning: 'text-bg-warning',
        error:   'text-bg-danger',
    };

    private readonly noticeSvc = inject(NoticeService);

    /** Control Center (global) notices awaiting the user, most important first, and excluding hints. */
    private readonly notices = computed(() => this.noticeSvc.global().filter(n => n.severity !== 'hint'));

    /** Number of notices awaiting the user. */
    readonly noticeCount = computed(() => this.notices().length);

    /** Title of the User button telling the number of notices, if there are any. */
    readonly noticeTitle = computed(() => {
        const n = this.noticeCount();
        return !n ? undefined : n === 1 ? $localize`1 notice` : $localize`${n} notices`;
    });

    /** Class of the notice count badge, after the most important of the notices. */
    readonly noticeBadgeClass = computed(() => {
        const sev = this.notices()[0]?.severity;
        return sev && sev !== 'hint' ? NavbarComponent.BadgeClass[sev] : '';
    });

    /** UI plugs destined for the navbar. */
    readonly plugs = inject(PluginService).uiPlugsForLocation('navbar.menu');

    /** Logo to show: the host's own, or its replacement supplied by a plugin. */
    readonly logo = inject(PluginService).logo();
}
