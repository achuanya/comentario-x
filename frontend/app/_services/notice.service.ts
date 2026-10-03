import { computed, inject, linkedSignal, Service, signal } from '@angular/core';
import {
    NavigationCancel, NavigationCancellationCode, NavigationEnd, NavigationError, NavigationSkipped, NavigationStart, Router, UrlTree,
} from '@angular/router';
import { Notice, NoticeInit, NoticePlacement, NoticeSeverity, NoticeSeverityOrder } from '../_models/notice';
import { PrincipalService } from './principal.service';
import { LocalSettingService } from './local-setting.service';

/** Notice initialisation properties, or just a message ID. */
export type NoticeInitOrMsgId = NoticeInit | string;

/**
 * Service that keeps the notices shown to the user, and remembers which of them they dismissed for good.
 */
@Service()
export class NoticeService {

    /** Time a flash notice stays for, in milliseconds. */
    static readonly FLASH_DELAY = 10_000;

    private readonly router          = inject(Router);
    private readonly principalSvc    = inject(PrincipalService);
    private readonly localSettingSvc = inject(LocalSettingService);

    /** All notices raised and not yet gone, dismissed ones included. */
    private readonly notices = signal<Notice[]>([]);

    /** IDs of notices dismissed for good by the current user (see dismissalId()). */
    private readonly dismissed = linkedSignal<Set<string>>(() => new Set(this.restoreDismissed()));

    /** Path of the current route, without query or fragment. */
    private readonly path = signal(this.pathOf(this.router.url));

    /** Number of page notice outlets placed by pages themselves (as opposed to fallback ones). */
    private readonly pageOutletCount = signal(0);

    /** Flash notice timers, by notice key. */
    private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

    /** Sequence number of the latest raised notice. */
    private lastSeq = 0;

    /**
     * Sequence number of the latest notice raised before the navigation under way started, or undefined if there's no
     * navigation under way. It survives a navigation's redirects, each of which is a navigation of its own.
     */
    private navStartSeq?: number;

    /**
     * Global notices to show, most important first. A notice whose only action leads to the current page isn't, since
     * that page tells the same and more.
     */
    readonly global = computed(() => {
        const path = this.path();
        return this.visible('global').filter(n => {
            const route = n.actions?.length === 1 ? n.actions[0].route : undefined;
            return !route || this.pathOf(route) !== path;
        });
    });

    /** Page notices to show, most important first. */
    readonly page = computed(() => this.visible('page'));

    /** Modal notices to show, most important first. Only the first one is shown at a time. */
    readonly modal = computed(() => this.visible('modal'));

    /** Sequence number of the latest notice shown, or 0 if there's none. */
    readonly latestSeq = computed(() =>
        Math.max(0, ...[...this.global(), ...this.page(), ...this.modal()].map(n => n.seq)));

    /** Whether the current page has placed its own page notice outlet, which makes fallback outlets stay empty. */
    readonly hasPageOutlet = computed(() => this.pageOutletCount() > 0);

    constructor() {
        this.router.events.subscribe(e => {
            if (e instanceof NavigationStart) {
                this.navStartSeq ??= this.lastSeq;
            } else if (e instanceof NavigationEnd) {
                this.path.set(this.pathOf(e.urlAfterRedirects));
                this.onNavigation();
            } else if (e instanceof NavigationCancel) {
                // A redirect or a newer navigation carries on where this one left off, anything else leaves the user
                // where they are
                if (e.code !== NavigationCancellationCode.Redirect && e.code !== NavigationCancellationCode.SupersededByNewNavigation) {
                    this.navStartSeq = undefined;
                }
            } else if (e instanceof NavigationError || e instanceof NavigationSkipped) {
                this.navStartSeq = undefined;
            }
        });
    }

    /**
     * Raise a notice, replacing any notice with the same key.
     * @param init Notice properties.
     */
    raise(init: NoticeInit): void {
        const placement = init.placement ?? 'page';
        const n: Notice = {
            ...init,
            key:       init.key ?? init.messageId ?? init.message ?? (init.errorCode ? `error-${init.errorCode}` : `notice-${this.lastSeq + 1}`),
            severity:  init.severity  ?? 'info',
            placement,
            // A modal notice stays until the user closes it or picks an action
            lifetime:  placement === 'modal' ? 'sticky' : init.lifetime ?? 'flash',
            dismiss:   init.dismiss   ?? 'once',
            seq:       ++this.lastSeq,
        };
        this.stopTimer(n.key);
        this.notices.update(nn => [...nn.filter(x => x.key !== n.key), n]);
        if (n.lifetime === 'flash') {
            this.startTimer(n.key);
        }
    }

    /**
     * Remove the notice with the given key, if there's one.
     * @param key Key of the notice.
     */
    retract(key: string): void {
        this.stopTimer(key);
        this.notices.update(nn => nn.filter(n => n.key !== key));
    }

    /**
     * Close the notice with the given key on the user's behalf, as its dismiss policy allows.
     * @param key Key of the notice.
     */
    dismiss(key: string): void {
        const n = this.notices().find(x => x.key === key);
        switch (n?.dismiss) {
            case 'persist':
                this.rememberDismissal(n.key, n.revision);
                this.retract(key);
                break;
            case 'once':
                this.retract(key);
                break;
        }
    }

    /**
     * Remove all notices in the given placement.
     * @param placement Placement to clear.
     */
    clear(placement: NoticePlacement = 'page'): void {
        this.notices().filter(n => n.placement === placement).forEach(n => this.stopTimer(n.key));
        this.notices.update(nn => nn.filter(n => n.placement !== placement));
    }

    /**
     * Stop the timer of a flash notice, for example while the user is hovering over it.
     * @param key Key of the notice.
     */
    hold(key: string): void {
        this.stopTimer(key);
    }

    /**
     * Restart the timer of a flash notice previously held.
     * @param key Key of the notice.
     */
    release(key: string): void {
        if (this.notices().find(n => n.key === key)?.lifetime === 'flash') {
            this.stopTimer(key);
            this.startTimer(key);
        }
    }

    /**
     * Whether the notice with the given key and revision was dismissed for good by the current user.
     */
    isDismissed(key: string, revision?: string): boolean {
        return this.dismissed().has(this.dismissalId(key, revision));
    }

    /**
     * Remember the notice with the given key and revision as dismissed for good by the current user, forgetting its
     * dismissals of other revisions: they would never be looked at again.
     */
    rememberDismissal(key: string, revision?: string): void {
        const set = new Set([...this.dismissed()].filter(id => id !== key && !id.startsWith(`${key}@`)))
            .add(this.dismissalId(key, revision));
        this.dismissed.set(set);

        // Only store dismissals of a known user
        const sk = this.storageKey();
        if (sk) {
            try {
                this.localSettingSvc.storeValue(sk, [...set]);
            } catch {
                // Storage unavailable or full: the dismissal holds until the page is reloaded
            }
        }
    }

    /**
     * Keys of the notices raised and not yet gone (dismissed ones included) that start with the given prefix.
     */
    keysWithPrefix(prefix: string): string[] {
        return this.notices().map(n => n.key).filter(k => k.startsWith(prefix));
    }

    /**
     * Register a page notice outlet placed by a page.
     * @return Function to call when the outlet is gone.
     */
    registerPageOutlet(): () => void {
        this.pageOutletCount.update(c => c + 1);
        return () => this.pageOutletCount.update(c => c - 1);
    }

    /** Add an info notice: a page one, going away after a while. */
    info(initOrMsgId: NoticeInitOrMsgId): void {
        this.raiseWith('info', 'flash', initOrMsgId);
    }

    /** Add a success notice: a page one, going away after a while. */
    success(initOrMsgId: NoticeInitOrMsgId): void {
        this.raiseWith('success', 'flash', initOrMsgId);
    }

    /** Add a warning notice: a page one, staying until the user leaves the page. */
    warning(initOrMsgId: NoticeInitOrMsgId): void {
        this.raiseWith('warning', 'route', initOrMsgId);
    }

    /** Add an error notice: a page one, staying until the user leaves the page. */
    error(initOrMsgId: NoticeInitOrMsgId): void {
        this.raiseWith('error', 'route', initOrMsgId);
    }

    /**
     * Raise a notice with the given severity, and the given lifetime unless the properties specify one.
     */
    private raiseWith(severity: NoticeSeverity, lifetime: NoticeInit['lifetime'], initOrMsgId: NoticeInitOrMsgId): void {
        const init = typeof initOrMsgId === 'string' ? {messageId: initOrMsgId} : initOrMsgId;
        this.raise({lifetime, ...init, severity});
    }

    /**
     * Notices in the given placement that the user hasn't dismissed for good, most important first, then newest first.
     */
    private visible(placement: NoticePlacement): Notice[] {
        const dismissed = this.dismissed();
        return this.notices()
            .filter(n => n.placement === placement && !dismissed.has(this.dismissalId(n.key, n.revision)))
            .sort((a, b) =>
                NoticeSeverityOrder.indexOf(a.severity) - NoticeSeverityOrder.indexOf(b.severity) || b.seq - a.seq);
    }

    /**
     * Drop notices, whatever their placement, once a navigation has reached its page, except sticky ones, those to be
     * carried over, and those raised while it was under way (by a guard, for instance), which are about the new page.
     * Carried over notices lose the flag.
     */
    private onNavigation(): void {
        const startSeq = this.navStartSeq ?? this.lastSeq;
        this.navStartSeq = undefined;
        const keep = (n: Notice) => n.seq > startSeq || n.lifetime === 'sticky' || n.carryOver;
        this.notices().filter(n => !keep(n)).forEach(n => this.stopTimer(n.key));
        this.notices.update(nn => nn.filter(keep).map(n => n.carryOver ? {...n, carryOver: false} : n));
    }

    /**
     * Path of the given route (a URL or commands), without query or fragment.
     */
    private pathOf(route: string | any[]): string {
        const t = typeof route === 'string' ? this.router.parseUrl(route) : this.router.createUrlTree(route);
        return this.router.serializeUrl(new UrlTree(t.root));
    }

    private startTimer(key: string): void {
        this.timers.set(key, setTimeout(() => this.retract(key), NoticeService.FLASH_DELAY));
    }

    private stopTimer(key: string): void {
        clearTimeout(this.timers.get(key));
        this.timers.delete(key);
    }

    private dismissalId(key: string, revision?: string): string {
        return revision ? `${key}@${revision}` : key;
    }

    /** Local storage key of the current user's dismissals, or undefined if there's no user. */
    private storageKey(): string | undefined {
        const id = this.principalSvc.principal()?.id;
        return id ? `notice.dismissed.${id}` : undefined;
    }

    private restoreDismissed(): string[] {
        const sk = this.storageKey();
        let ids: string[] | undefined;
        try {
            ids = sk ? this.localSettingSvc.restoreValue<string[]>(sk) : undefined;
        } catch {
            // Storage unavailable: nothing's remembered
        }
        return Array.isArray(ids) ? ids : [];
    }
}
