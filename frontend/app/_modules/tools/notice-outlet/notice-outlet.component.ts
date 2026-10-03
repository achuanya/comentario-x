import { afterRenderEffect, booleanAttribute, Component, computed, DestroyRef, ElementRef, inject, input, OnInit, signal, viewChild, viewChildren } from '@angular/core';
import { Notice, NoticePlacement, NoticeSeverity } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { NoticeComponent } from '../notice/notice.component';

/**
 * Region that shows the notices of one placement. A page places a page outlet under its heading; a fallback outlet
 * (the Control Center's, the app's) stays empty while the current page has placed one of its own. The modal outlet
 * shows its first notice in a modal dialog.
 *
 * A page outlet scrolls a new error or warning into view: it's what a failed action far down a long page reports, and
 * the user would otherwise see nothing happen.
 */
@Component({
    selector: 'app-notice-outlet',
    templateUrl: './notice-outlet.component.html',
    styleUrls: ['./notice-outlet.component.scss'],
    host: {
        '[attr.data-placement]': 'placement()',
    },
    imports: [
        NoticeComponent,
    ],
})
export class NoticeOutletComponent implements OnInit {

    /** Number of notices shown before the rest collapse behind a "Show more" button, by placement. */
    static readonly MaxShown: Record<NoticePlacement, number> = {global: 2, page: 3, modal: 1};

    /** Severities of the page notices scrolled into view as they appear. */
    static readonly Revealed: NoticeSeverity[] = ['error', 'warning'];

    private readonly noticeSvc  = inject(NoticeService);
    private readonly destroyRef = inject(DestroyRef);

    /** Placement of the notices to show. */
    readonly placement = input.required<NoticePlacement>();

    /** Whether this is a fallback outlet, only used when the page has placed no outlet of its own. */
    readonly fallback = input(false, {transform: booleanAttribute});

    /** Dialog of the modal notice shown, if any. */
    private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

    /** Elements of the non-modal notices shown, in the order of shown(). */
    private readonly items = viewChildren<NoticeComponent, ElementRef<HTMLElement>>('item', {read: ElementRef});

    /** Sequence number of the latest notice scrolled into view. */
    private revealedSeq = 0;

    /** Whether the user asked to see all notices. */
    readonly expanded = signal(false);

    /** Sequence number of the latest notice shown anywhere. */
    readonly latestSeq = this.noticeSvc.latestSeq;

    /** All notices for this outlet. */
    private readonly notices = computed(() => {
        switch (this.placement()) {
            case 'global':
                return this.noticeSvc.global();
            case 'modal':
                return this.noticeSvc.modal();
        }
        return this.fallback() && this.noticeSvc.hasPageOutlet() ? [] : this.noticeSvc.page();
    });

    /** Notices shown, capped unless expanded. */
    readonly shown = computed(() => {
        const nn = this.notices();
        return this.expanded() && this.placement() !== 'modal' ? nn : nn.slice(0, NoticeOutletComponent.MaxShown[this.placement()]);
    });

    /** Number of notices not shown. */
    readonly hiddenCount = computed(() => this.notices().length - this.shown().length);

    constructor() {
        // Open the dialog of each modal notice as it appears. It closes by being removed once the notice is gone
        afterRenderEffect(() => {
            const d = this.dialog()?.nativeElement;
            if (d && !d.open) {
                d.showModal?.();
            }
        });

        // Scroll each new error or warning of a page outlet into view
        afterRenderEffect(() => this.reveal());
    }

    ngOnInit(): void {
        // Let fallback outlets know this page has its own
        if (this.placement() === 'page' && !this.fallback()) {
            this.destroyRef.onDestroy(this.noticeSvc.registerPageOutlet());
        }
    }

    /**
     * Handle the Escape key in a modal notice's dialog: it closes the notice if the notice can be closed at all.
     */
    escape(e: Event, n: Notice): void {
        // The dialog is only closed by the notice going away
        e.preventDefault();
        this.noticeSvc.dismiss(n.key);
    }

    /**
     * Scroll the newest error or warning shown in a page outlet into view, unless it's been scrolled to already. A
     * notice already in view stays put.
     */
    private reveal(): void {
        if (this.placement() !== 'page') {
            return;
        }

        // Find the newest notice to reveal
        const nn = this.shown();
        const target = nn
            .filter(n => NoticeOutletComponent.Revealed.includes(n.severity) && n.seq > this.revealedSeq)
            .reduce<Notice | undefined>((a, n) => !a || n.seq > a.seq ? n : a, undefined);

        // Scroll the target, if any, into view and remember it
        if (target) {
            this.revealedSeq = target.seq;
            this.items()[nn.indexOf(target)]?.nativeElement.scrollIntoView({block: 'nearest', behavior: 'smooth'});
        }
    }
}
