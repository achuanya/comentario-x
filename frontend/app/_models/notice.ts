/** How important a notice is, which also decides its look and how it's announced. */
export type NoticeSeverity = 'hint' | 'info' | 'success' | 'warning' | 'error';

/**
 * Where a notice raised through NoticeService is shown:
 * - global: a band atop every Control Center page, for conditions about the user or the instance;
 * - page: the top of the current page, for outcomes of what the user just did;
 * - modal: a dialog over the whole app, for what the user must take in before going on (signed out, account deleted),
 *   or must wait for (a `progress` notice, with no way to close it, until its owner retracts it). One is shown at a
 *   time; it's always sticky, and leaves through its close button, one of its actions, or being retracted.
 * Inline notices are declared in a template (<app-notice>) and never go through the service.
 */
export type NoticePlacement = 'global' | 'page' | 'modal';

/**
 * How long a notice stays:
 * - flash: until a timeout (paused while hovered or focused) or the next navigation;
 * - route: until the next navigation;
 * - sticky: until retracted by whoever raised it (or closed by the user, when `dismissal !== 'none'`).
 */
export type NoticeLifetime = 'flash' | 'route' | 'sticky';

/**
 * Whether and how the user can close a notice:
 * - none: they can't; the condition has to be fixed, or the owner retracts the notice;
 * - once: it's gone until raised again;
 * - persist: it's gone for good in this browser, for its key and revision.
 */
export type NoticeDismissal = 'none' | 'once' | 'persist';

/** A button on a notice. */
export interface NoticeAction {
    /** Button label, already translated. */
    readonly label: string;
    /** Route or commands to navigate to on click. */
    readonly route?: string | any[];
    /** Callback to run on click. */
    readonly callback?: () => void;
    /** Whether it's the notice's main action. */
    readonly primary?: boolean;
}

/** Properties a notice is raised with. Everything not given gets a default. */
export interface NoticeInit {
    /** Stable identity: a notice raised with the key of one already shown replaces it. Defaults to the message ID or text. */
    readonly key?: string;
    /** Revision of the notice's content: a persisted dismissal only holds for the revision it was made for. */
    readonly revision?: string;
    /** Notice severity. Defaults to 'info'. */
    readonly severity?: NoticeSeverity;
    /** Where to show the notice. Defaults to 'page'. */
    readonly placement?: NoticePlacement;
    /** How long the notice stays. Defaults to 'flash'; a modal notice is always 'sticky'. */
    readonly lifetime?: NoticeLifetime;
    /** Whether the user can close it. Defaults to 'once'. */
    readonly dismissal?: NoticeDismissal;
    /** Optional title, already translated. */
    readonly title?: string;
    /** Optional message ID known to ServerMessageComponent, like 'this-fish-cannot-be-fried'. */
    readonly messageId?: string;
    /** Optional message text. Must be provided if `messageId` isn't specified. */
    readonly message?: string;
    /** Optional message as HTML, taking precedence over the above. It's sanitised when rendered, but it's best given sanitised. */
    readonly messageHtml?: string;
    /** Optional details, shown in brackets after the message. */
    readonly details?: string;
    /** Optional error object, shown as collapsible technical details. */
    readonly error?: any;
    /** Optional HTTP error code. */
    readonly errorCode?: number;
    /** Optional buttons. */
    readonly actions?: NoticeAction[];
    /** Whether the notice survives the next navigation (after which the flag is cleared). */
    readonly carryOver?: boolean;
    /** Optional documentation page path, shown as an info icon. */
    readonly docLink?: string;
    /** Whether the notice is about something under way, which shows a spinner in place of the severity's icon. */
    readonly progress?: boolean;
}

/** A notice as NoticeService keeps it. */
export interface Notice extends NoticeInit {
    readonly key:       string;
    readonly severity:  NoticeSeverity;
    readonly placement: NoticePlacement;
    readonly lifetime:  NoticeLifetime;
    readonly dismissal: NoticeDismissal;
    /** Sequence number, growing with each notice raised; the highest one is the latest. */
    readonly seq:       number;
}

/** Severities from the most to the least important, which is the order notices are shown in. */
export const NoticeSeverityOrder: NoticeSeverity[] = ['error', 'warning', 'info', 'success', 'hint'];
