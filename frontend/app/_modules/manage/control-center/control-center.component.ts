import { Component, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import { NavigationStart, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faArrowDownUpAcrossLine, faAt, faChartLine, faChevronRight, faComments, faFileLines, faList, faPuzzlePiece, faQuestionCircle, faScroll, faSignOutAlt, faTachometerAlt, faUsers, faUsersRectangle, faWrench } from '@fortawesome/free-solid-svg-icons';
import { Paths } from '../../../_utils/consts';
import { AuthService } from '../../../_services/auth.service';
import { DomainSelectorService } from '../_services/domain-selector.service';
import { CommentService } from '../_services/comment.service';
import { UpdatesBadgeComponent } from '../badges/updates-badge/updates-badge.component';
import { UserAvatarComponent } from '../../tools/user-avatar/user-avatar.component';
import { ConfirmDirective } from '../../tools/_directives/confirm.directive';
import { PrincipalService } from '../../../_services/principal.service';
import { NoticeOutletComponent } from '../../tools/notice-outlet/notice-outlet.component';
import { PluginService } from '../../plugin/_services/plugin.service';
import { InstanceBadgeComponent } from '../../tools/instance-badge/instance-badge.component';

@Component({
    selector: 'app-control-center',
    templateUrl: './control-center.component.html',
    styleUrls: ['./control-center.component.scss'],
    imports: [
        FaIconComponent,
        RouterLink,
        RouterLinkActive,
        UpdatesBadgeComponent,
        UserAvatarComponent,
        ConfirmDirective,
        RouterOutlet,
        NgOptimizedImage,
        NoticeOutletComponent,
        NgTemplateOutlet,
        InstanceBadgeComponent,
    ],
})
export class ControlCenterComponent {

    private readonly router       = inject(Router);
    private readonly authSvc      = inject(AuthService);
    private readonly principalSvc = inject(PrincipalService);
    private readonly pluginSvc    = inject(PluginService);

    /** Whether the sidebar is open by the user (only applies to small screens). */
    expanded = false;

    /** Domain/user metadata. */
    readonly domainMeta = inject(DomainSelectorService).domainMeta;
    readonly principal = this.principalSvc.principal;
    readonly principalUpdated = this.principalSvc.updatedTime;

    readonly Paths = Paths;

    readonly pendingCommentCount = inject(CommentService).countPending;

    /** Logo to show: the host's own, or its replacement supplied by a plugin. */
    readonly logo = this.pluginSvc.logo();

    /** UI plugs listed in the sidebar, per section. */
    readonly plugs = {
        main:    this.pluginSvc.uiPlugsForLocation('sidebar.main'),
        admin:   this.pluginSvc.uiPlugsForLocation('sidebar.admin'),
        account: this.pluginSvc.uiPlugsForLocation('sidebar.account'),
    };

    // Icons
    readonly faArrowDownUpAcrossLine = faArrowDownUpAcrossLine;
    readonly faAt                    = faAt;
    readonly faChevronRight          = faChevronRight;
    readonly faChartLine             = faChartLine;
    readonly faComments              = faComments;
    readonly faFileLines             = faFileLines;
    readonly faList                  = faList;
    readonly faPuzzlePiece           = faPuzzlePiece;
    readonly faQuestionCircle        = faQuestionCircle;
    readonly faScroll                = faScroll;
    readonly faSignOutAlt            = faSignOutAlt;
    readonly faTachometerAlt         = faTachometerAlt;
    readonly faUsers                 = faUsers;
    readonly faUsersRectangle        = faUsersRectangle;
    readonly faWrench                = faWrench;

    constructor() {
        // Collapse the sidebar on route change
        this.router.events
            .pipe(takeUntilDestroyed())
            .subscribe(e => e instanceof NavigationStart && (this.expanded = false));
    }

    logout() {
        // Log off, then redirect to the home page
        this.authSvc.logout().subscribe(() => this.router.navigate(['/']));
    }

    toggleExpanded() {
        this.expanded = !this.expanded;
    }
}
