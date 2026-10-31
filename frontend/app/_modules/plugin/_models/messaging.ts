//======================================================================================================================
// Plugin message events
//======================================================================================================================

/** Message event kinds. */
export enum PluginEventKind {
    /** Subscription request. */
    SubRequest = 'ComentarioPluginSubscriptionRequest',
    /** Subscription emission. */
    SubEmission = 'ComentarioPluginSubscriptionEmission',
    /** Response to a plugin's port request carrying a request ID. */
    Response = 'ComentarioPluginResponse',
}

/**
 * Plugin message subscription flags.
 */
export enum PluginSubscriptionKind {
    /** Authentication status. */
    AuthStatus = 'AUTH_STATUS',
    /** Domain events. */
    DomainEvents = 'DOMAIN_EVENTS',
}

/**
 * Payload of an incoming plugin subscription request message event.
 */
export interface PluginEventPayload {
    /** Event kind. */
    kind: PluginEventKind;
    /** ID of the plugin opening the port, as its config declares it. */
    pluginId: string;
    /** Subscription kinds the plugin is interested in. */
    subscriptionKinds: PluginSubscriptionKind[];
}

//======================================================================================================================
// Comentario ⇒ plugin port message events
//======================================================================================================================

/**
 * Payload of an outgoing subscription message event.
 */
export interface ComentarioPortEventPayload<T> {
    /** Event kind. */
    kind: PluginEventKind;
    /** Subscription kind the message is about. */
    subscriptionKind: PluginSubscriptionKind;
    /** The object emitted by the subscription. */
    data: T;
}

/** Reason for a port request to fail. */
export type ComentarioPortResponseError =
    /** The host doesn't know the request's kind, or doesn't allow what it asks for. */
    'unsupported';

/**
 * Payload of an outgoing response to a port request (see PluginPortEventRequest).
 */
export interface ComentarioPortResponsePayload<T> {
    /** Event kind, always PluginEventKind.Response. */
    kind: PluginEventKind.Response;
    /** ID of the request being answered. */
    requestId: string;
    /** Response data, if the request succeeded. */
    data?: T;
    /** Reason for the failure, if the request failed. */
    error?: ComentarioPortResponseError;
}

//======================================================================================================================
// Plugin ⇒ Comentario port message events
//======================================================================================================================

/** Plugin message event kinds. */
export enum PluginPortEventKind {
    /** Application navigation request. */
    NavigationRequest = 'navigationRequest',
    /** Request to reload the current principal. */
    ReloadPrincipalRequest = 'reloadPrincipalRequest',
    /** Request to show a confirmation dialog, answered with a response. */
    ConfirmRequest = 'confirmRequest',
    /** Request to raise a notice, or replace the one with the same key. */
    RaiseNoticeRequest = 'raiseNoticeRequest',
    /** Request to retract a notice. */
    RetractNoticeRequest = 'retractNoticeRequest',
}

/**
 * Base type of port message event payload.
 */
export interface PluginPortEventBase {
    /** Event kind. */
    readonly kind: PluginPortEventKind;
}

/**
 * Base type of port message event payload that expects a response. The host answers every such request, whether it
 * knows its kind or not, with a ComentarioPortResponsePayload carrying the same requestId.
 */
export interface PluginPortEventRequest extends PluginPortEventBase {
    /** Request ID, chosen by the plugin and unique among its outstanding requests. */
    readonly requestId: string;
}

/** Payload for the NavigationRequest event. */
export interface PluginPortEventNavigationRequest extends PluginPortEventBase {
    /** Route or commands to navigate to. */
    readonly route: string | any[];
}

/** Payload for the ReloadPrincipalRequest event. */
export type PluginPortEventReloadPrincipalRequest = PluginPortEventBase;

/**
 * Payload for the RaiseNoticeRequest event. It needs no response, but gets one if it carries a request ID, so that a
 * plugin can tell whether the host took it: a host that doesn't know the kind fails it with 'unsupported', and so does
 * one that won't show the notice: one with an unknown placement, severity, lifetime or dismissal policy, a text field
 * that isn't a string, a progress flag that isn't a boolean, a malformed action, or a new key once the plugin has 10
 * notices up.
 */
export interface PluginPortEventRaiseNoticeRequest extends PluginPortEventBase {
    /** Optional request ID, see above. */
    readonly requestId?: string;
    /** Notice key, unique within the plugin. The host prepends '<pluginId>:' to it. */
    readonly key: string;
    /** Optional revision of the notice's content: a persisted dismissal only holds for the revision it was made for. */
    readonly revision?: string;
    /** Notice severity. */
    readonly severity: 'hint' | 'info' | 'success' | 'warning' | 'error';
    /** Where to show the notice. A modal one is always sticky. */
    readonly placement: 'global' | 'page' | 'modal';
    /** How long the notice stays: until a timeout or the next navigation, until the next navigation, until retracted. */
    readonly lifetime: 'flash' | 'route' | 'sticky';
    /** Whether the user can close the notice: not at all, until it's raised again, for good (per key and revision). */
    readonly dismissal: 'none' | 'once' | 'persist';
    /** Optional title, already translated. */
    readonly title?: string;
    /** Notice text, already translated. Limited HTML (like strong, em, br, a), which is sanitised by the host. */
    readonly message?: string;
    /** Message ID known to Comentario, like 'this-fish-cannot-be-fried', used if there's no `message`. */
    readonly messageId?: string;
    /** Optional HTTP error code, which also stands for the message if neither of the above is known. */
    readonly errorCode?: number;
    /** Optional details, shown in brackets after the message. */
    readonly details?: string;
    /** Optional error object, shown as collapsible technical details. It must survive structured cloning. */
    readonly error?: any;
    /** Optional buttons, each navigating to a route. */
    readonly actions?: PluginNoticeAction[];
    /** Whether the notice is about something under way, which shows a spinner in place of the severity's icon. */
    readonly progress?: boolean;
}

/** A button on a plugin's notice. */
export interface PluginNoticeAction {
    /** Button label, already translated. */
    readonly label: string;
    /** Route or commands to navigate to on click. */
    readonly route: string | any[];
    /** Whether it's the notice's main action. */
    readonly primary?: boolean;
}

/** Payload for the RetractNoticeRequest event. Like RaiseNoticeRequest, it's answered if it carries a request ID. */
export interface PluginPortEventRetractNoticeRequest extends PluginPortEventBase {
    /** Optional request ID. */
    readonly requestId?: string;
    /** Key of the notice, as it was raised. */
    readonly key: string;
}

/** Payload for the ConfirmRequest event. Answered with PluginPortConfirmResponse. */
export interface PluginPortEventConfirmRequest extends PluginPortEventRequest {

    /** Optional dialog title, already translated. */
    readonly title?: string;

    /** Dialog content, already translated. Limited HTML (like p, strong, em, br), which is sanitised by the host. */
    readonly message: string;

    /** Action button label, already translated. */
    readonly actionLabel: string;

    /** Optional action button type, defaults to 'danger'. */
    readonly actionType?: 'primary' | 'secondary' | 'success' | 'warning' | 'danger';

    /** Optional dialog icon, defaults to 'warning'. */
    readonly icon?: 'warning' | 'question' | 'info';
}

/** Response data for the ConfirmRequest event. */
export interface PluginPortConfirmResponse {
    /** Whether the user clicked the action button, as opposed to cancelling or dismissing the dialog. */
    confirmed: boolean;
}
