import { Component, computed, inject, input, signal } from '@angular/core';
import { JsonPipe } from '@angular/common';
import { Router } from '@angular/router';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faCheck, faChevronDown, faCircleExclamation, faExclamationTriangle, faInfoCircle, faLightbulb, IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { NgbCollapse } from '@ng-bootstrap/ng-bootstrap';
import { Highlight } from 'ngx-highlightjs';
import { Notice, NoticeAction, NoticeDismissal, NoticeSeverity } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { ServerMessageComponent } from '../server-message/server-message.component';
import { InfoIconComponent } from '../info-icon/info-icon.component';
import { SpinnerDirective } from '../_directives/spinner.directive';

/**
 * A notice, either raised through NoticeService and rendered by a notice outlet (the `notice` input), or declared
 * inline in a template, with its content projected.
 */
@Component({
    selector: 'app-notice',
    templateUrl: './notice.component.html',
    styleUrls: ['./notice.component.scss'],
    host: {
        '[attr.hidden]': 'hidden() || null',
        '(mouseenter)':  'pauseTimer()',
        '(mouseleave)':  'resumeTimer()',
        '(focusin)':     'pauseTimer()',
        '(focusout)':    'resumeTimer()',
    },
    imports: [
        FaIconComponent,
        Highlight,
        InfoIconComponent,
        JsonPipe,
        NgbCollapse,
        ServerMessageComponent,
        SpinnerDirective,
    ],
})
export class NoticeComponent {

    private readonly router    = inject(Router);
    private readonly noticeSvc = inject(NoticeService);

    /** Notice raised through NoticeService. When given, the inputs below are ignored. */
    readonly notice = input<Notice>();

    /** Severity of an inline notice. */
    readonly severity = input<NoticeSeverity>('hint');

    /** Key of an inline notice, required for its dismissal to persist. */
    readonly key = input<string>();

    /**
     * Revision of an inline notice's content. A persisted dismissal only holds for the revision it was made for, so it
     * has to change along with the text whenever the notice says something the user should read again.
     */
    readonly revision = input<string>();

    /** Whether and how an inline notice can be closed. */
    readonly dismissal = input<NoticeDismissal>('none');

    /** Title of an inline notice (not `title`, which would also give the element a tooltip). */
    readonly heading = input<string>();

    /** Documentation page path of an inline notice. */
    readonly docLink = input<string>();

    /** Effective notice properties. */
    readonly sev       = computed(() => this.notice()?.severity ?? this.severity());
    readonly title     = computed(() => this.notice() ? this.notice()!.title : this.heading());
    readonly doc       = computed(() => this.notice() ? this.notice()!.docLink : this.docLink());
    readonly closeable = computed(() => (this.notice()?.dismissal ?? this.dismissal()) !== 'none');
    readonly modal     = computed(() => this.notice()?.placement === 'modal');
    readonly progress  = computed(() => !!this.notice()?.progress);

    /** Whether an inline notice was closed by the user. */
    private readonly closed = signal(false);

    /** Whether an inline notice is to be hidden, because the user closed it now or for good earlier. */
    readonly hidden = computed(() => {
        if (this.notice()) {
            return false;
        }
        const k = this.key();
        return this.closed() || this.dismissal() === 'persist' && !!k && this.noticeSvc.isDismissed(k, this.revision());
    });

    /** Whether the technical details are expanded. */
    readonly techDetailsOpen = signal(false);

    /** Icon by severity. */
    readonly Icons: Record<NoticeSeverity, IconDefinition> = {
        hint:    faLightbulb,
        info:    faInfoCircle,
        success: faCheck,
        warning: faExclamationTriangle,
        error:   faCircleExclamation,
    };

    // Icons
    readonly faChevronDown = faChevronDown;

    /**
     * Close the notice on the user's behalf.
     */
    close(): void {
        const n = this.notice();
        if (n) {
            this.noticeSvc.dismiss(n.key);
            return;
        }

        // Inline notice: remember the dismissal if it's to persist
        const k = this.key();
        if (this.dismissal() === 'persist' && k) {
            this.noticeSvc.rememberDismissal(k, this.revision());
        }
        this.closed.set(true);
    }

    /**
     * Run the given action.
     */
    runAction(a: NoticeAction): void {
        // An action is the answer to a modal notice, which then goes
        const n = this.notice();
        if (n?.placement === 'modal') {
            this.noticeSvc.retract(n.key);
        }

        if (typeof a.route === 'string') {
            this.router.navigateByUrl(a.route);
        } else if (Array.isArray(a.route)) {
            this.router.navigate(a.route);
        }
        a.callback?.();
    }

    /** Keep a flash notice from going away while the user is on it. */
    pauseTimer(): void {
        const n = this.notice();
        if (n) {
            this.noticeSvc.pauseTimer(n.key);
        }
    }

    /** Let a flash notice go away again. */
    resumeTimer(): void {
        const n = this.notice();
        if (n) {
            this.noticeSvc.resumeTimer(n.key);
        }
    }
}
