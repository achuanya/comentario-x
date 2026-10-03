import { afterRenderEffect, booleanAttribute, Component, computed, DestroyRef, ElementRef, inject, input, linkedSignal, OnInit, viewChild, viewChildren } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { Notice, NoticePlacement, NoticeSeverity } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { NoticeComponent } from '../notice/notice.component';
import { AnnouncerComponent } from '../announcer/announcer.component';

/**
 * Region that shows the notices of one placement. A page places a page outlet under its heading; a fallback outlet
 * (the Control Center's, the app's) stays empty while the current page has placed one of its own. The modal outlet
 * shows its first notice in a modal dialog, and gives the focus back to where it was once the notice is gone.
 *
 * When there are more notices than the outlet shows, the rest collapse behind a "Show more" button, but the latest one
 * is always among those shown: it's what the user has just caused.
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
        AnnouncerComponent,
        NoticeComponent,
    ],
})
export class NoticeOutletComponent implements OnInit {

    /** Number of notices shown before the rest collapse behind a "Show more" button, by placement. */
    static readonly MaxShown: Record<NoticePlacement, number> = {global: 2, page: 3, modal: 1};

    /** Severities of the page notices scrolled into view as they appear. */
    static readonly Revealed: NoticeSeverity[] = ['error', 'warning'];

    private readonly doc        = inject<Document>(DOCUMENT);
    private readonly noticeSvc  = inject(NoticeService);
    private readonly destroyRef = inject(DestroyRef);

    /** The latest navigation to have ended. */
    private readonly navigation = toSignal(inject(Router).events.pipe(filter(e => e instanceof NavigationEnd)));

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

    /** Element that had the focus before the modal dialog opened, which gets it back once the dialog is gone. */
    private returnFocus?: HTMLElement;

    /**
     * Whether the user asked to see all notices. It resets on navigation and once there are no notices left, since a
     * global or fallback outlet outlives both.
     */
    readonly expanded = linkedSignal({
        source:      () => ({nav: this.navigation(), empty: !this.notices().length}),
        computation: () => false,
    });

    /** All notices for this outlet. */
    private readonly notices = computed(() => {
        switch (this.placement()) {
            case 'global':
                return this.noticeSvc.global();
            case 'modal':
                return this.noticeSvc.modal();
        }
        return this.fallback() && this.noticeSvc.hasOwnPageOutlet() ? [] : this.noticeSvc.page();
    });

    /**
     * Notices shown, capped unless expanded. A modal outlet shows the most important notice; others make sure the latest
     * one is shown, in place of the last of the capped ones if need be.
     */
    readonly shown = computed(() => {
        const nn = this.notices();
        const max = NoticeOutletComponent.MaxShown[this.placement()];
        if (this.placement() === 'modal') {
            return nn.slice(0, max);
        }
        if (this.expanded() || nn.length <= max) {
            return nn;
        }
        // A latest notice left out is no more important than any of those shown, so it can go last
        const latest = nn.reduce((a, n) => n.seq > a.seq ? n : a);
        const capped = nn.slice(0, max);
        if (!capped.includes(latest)) {
            capped[max - 1] = latest;
        }
        return capped;
    });

    /** Number of notices not shown. */
    readonly hiddenCount = computed(() => this.notices().length - this.shown().length);

    constructor() {
        // Open the dialog of each modal notice as it appears. It closes by being removed once the notice is gone, which
        // doesn't give the focus back the way closing it would
        afterRenderEffect(() => {
            const d = this.dialog()?.nativeElement;
            if (d) {
                if (!d.open) {
                    const a = this.doc.activeElement;
                    this.returnFocus ??= a instanceof HTMLElement && a !== this.doc.body ? a : undefined;
                    d.showModal?.();
                }
            } else if (this.returnFocus) {
                if (this.returnFocus.isConnected) {
                    this.returnFocus.focus();
                }
                this.returnFocus = undefined;
            }
        });

        // Scroll each new error or warning of a page outlet into view
        afterRenderEffect(() => this.reveal());
    }

    ngOnInit(): void {
        // Let fallback outlets know this page has its own
        if (this.placement() === 'page' && !this.fallback()) {
            this.destroyRef.onDestroy(this.noticeSvc.registerOwnPageOutlet());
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
     * Handle a modal notice's dialog closing while the notice is there, which the browser may do on its own (Chrome
     * does on a repeated Escape, whatever the cancel handler says). The notice is dismissed if it can be, and the
     * dialog shown again otherwise.
     */
    closed(d: HTMLDialogElement, n: Notice): void {
        // A dialog removed along with its notice is of no concern
        if (!d.isConnected) {
            return;
        }
        this.noticeSvc.dismiss(n.key);
        if (this.noticeSvc.modal()[0]?.key === n.key) {
            d.showModal?.();
        }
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
