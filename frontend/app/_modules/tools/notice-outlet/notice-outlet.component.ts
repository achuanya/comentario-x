import { booleanAttribute, Component, computed, DestroyRef, inject, input, OnInit, signal } from '@angular/core';
import { NoticePlacement } from '../../../_models/notice';
import { NoticeService } from '../../../_services/notice.service';
import { NoticeComponent } from '../notice/notice.component';

/**
 * Region that shows the notices of one placement. A page places a page outlet under its heading; a fallback outlet
 * (the Control Center's, the app's) stays empty while the current page has placed one of its own.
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
    static readonly MaxShown: Record<NoticePlacement, number> = {global: 2, page: 3};

    private readonly noticeSvc  = inject(NoticeService);
    private readonly destroyRef = inject(DestroyRef);

    /** Placement of the notices to show. */
    readonly placement = input.required<NoticePlacement>();

    /** Whether this is a fallback outlet, only used when the page has placed no outlet of its own. */
    readonly fallback = input(false, {transform: booleanAttribute});

    /** Whether the user asked to see all notices. */
    readonly expanded = signal(false);

    /** Sequence number of the latest notice shown anywhere. */
    readonly latestSeq = this.noticeSvc.latestSeq;

    /** All notices for this outlet. */
    private readonly notices = computed(() => {
        if (this.placement() === 'global') {
            return this.noticeSvc.global();
        }
        return this.fallback() && this.noticeSvc.hasPageOutlet() ? [] : this.noticeSvc.page();
    });

    /** Notices shown, capped unless expanded. */
    private readonly shown = computed(() => {
        const nn = this.notices();
        return this.expanded() ? nn : nn.slice(0, NoticeOutletComponent.MaxShown[this.placement()]);
    });

    /** Flash notices shown, which stick to the top of the content while there. */
    readonly flash = computed(() => this.shown().filter(n => n.lifetime === 'flash'));

    /** Other notices shown, which scroll with the page. */
    readonly lasting = computed(() => this.shown().filter(n => n.lifetime !== 'flash'));

    /** Number of notices not shown. */
    readonly hiddenCount = computed(() => this.notices().length - this.shown().length);

    ngOnInit(): void {
        // Let fallback outlets know this page has its own
        if (this.placement() === 'page' && !this.fallback()) {
            this.destroyRef.onDestroy(this.noticeSvc.registerPageOutlet());
        }
    }
}
