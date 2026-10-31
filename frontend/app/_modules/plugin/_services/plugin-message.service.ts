import { effect, inject, Injector, SecurityContext, Service } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { fromEvent } from 'rxjs';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../../_services/auth.service';
import { faCircleInfo, faCircleQuestion, faExclamationTriangle, IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { ComentarioPortEventPayload, ComentarioPortResponseError, ComentarioPortResponsePayload, PluginEventKind, PluginEventPayload, PluginPortConfirmResponse, PluginPortEventBase, PluginPortEventConfirmRequest, PluginPortEventKind, PluginPortEventNavigationRequest, PluginNoticeAction, PluginPortEventRaiseNoticeRequest, PluginPortEventReloadPrincipalRequest, PluginPortEventRequest, PluginPortEventRetractNoticeRequest, PluginSubscriptionKind } from '../_models/messaging';
import { Principal } from '../../../../generated-api';
import { NoticeService } from '../../../_services/notice.service';
import { NoticeSeverityOrder } from '../../../_models/notice';
import { DomainEventService } from '../../manage/_services/domain-event.service';
import { DomainEvent } from '../../manage/_models/domain-event';
import { PrincipalService } from '../../../_services/principal.service';
import { DialogService } from '../../manage/_services/dialog.service';
import { ConfigService } from '../../../_services/config.service';

type MessageSender<T> = (msg: ComentarioPortEventPayload<T>) => void;
type PluginPortResponder = <T>(requestId: string, data?: T, error?: ComentarioPortResponseError) => void;
type PluginPortEventHandler<T extends PluginPortEventBase> = (data: T, respond: PluginPortResponder, ctx: PortContext) => void;

/** What the host knows about a plugin's port. */
interface PortContext {
    /** ID of the plugin that opened the port. */
    readonly pluginId: string;
    /** Keys of the notices raised through the port and not yet retracted, as scoped by the host. */
    readonly noticeKeys: Set<string>;
}

/** Placements a plugin's notice may have. */
const PluginNoticePlacements: readonly PluginPortEventRaiseNoticeRequest['placement'][] = ['global', 'page', 'modal'];

/** Lifetimes a plugin's notice may have. */
const PluginNoticeLifetimes: readonly PluginPortEventRaiseNoticeRequest['lifetime'][] = ['flash', 'route', 'sticky'];

/** Dismissal policies a plugin's notice may have. */
const PluginNoticeDismissals: readonly PluginPortEventRaiseNoticeRequest['dismissal'][] = ['none', 'once', 'persist'];

/** Maximum number of notices a plugin may have at a time. */
const MaxNoticesPerPlugin = 10;

/** Whether the given value is undefined or a string. */
const isOptString = (v: unknown): v is string | undefined => v === undefined || typeof v === 'string';

/** Whether the given value is a valid action of a plugin's notice. */
const isValidAction = (a: any): a is PluginNoticeAction =>
    typeof a === 'object' && !!a && typeof a.label === 'string' && !!a.label &&
    (typeof a.route === 'string' || Array.isArray(a.route)) &&
    (a.primary === undefined || typeof a.primary === 'boolean');

/**
 * Whether the given notice raised by a plugin is one the host can show: its enumerations hold known values, its texts
 * are strings, and its actions are well-formed. Anything else would break the notice's rendering or sorting.
 */
const isValidNotice = (d: PluginPortEventRaiseNoticeRequest): boolean =>
    PluginNoticePlacements.includes(d.placement) &&
    NoticeSeverityOrder.includes(d.severity) &&
    PluginNoticeLifetimes.includes(d.lifetime) &&
    PluginNoticeDismissals.includes(d.dismissal) &&
    [d.revision, d.title, d.message, d.messageId, d.details].every(isOptString) &&
    (d.progress === undefined || typeof d.progress === 'boolean') &&
    (d.errorCode === undefined || Number.isFinite(d.errorCode)) &&
    (d.actions === undefined || Array.isArray(d.actions) && d.actions.every(isValidAction));

/** Icons available to plugins' confirmation dialogs, by name. */
const ConfirmIcons: Record<NonNullable<PluginPortEventConfirmRequest['icon']>, IconDefinition> = {
    warning:  faExclamationTriangle,
    question: faCircleQuestion,
    info:     faCircleInfo,
};

/**
 * Service that maintains communication with plugins.
 * WARNING: unstable API!
 */
@Service()
export class PluginMessageService {

    private readonly injector       = inject(Injector);
    private readonly router         = inject(Router);
    private readonly authSvc        = inject(AuthService);
    private readonly principalSvc   = inject(PrincipalService);
    private readonly noticeSvc      = inject(NoticeService);
    private readonly domainEventSvc = inject(DomainEventService);
    private readonly dialogSvc      = inject(DialogService);
    private readonly configSvc      = inject(ConfigService);
    private readonly sanitizer      = inject(DomSanitizer);

    /** Handle NavigationRequest port message. */
    private readonly handlePE_NavigationRequest: PluginPortEventHandler<PluginPortEventNavigationRequest> = data => {
        // If route is a string, it's a path
        if (typeof data.route === 'string') {
             this.router.navigateByUrl(data.route);

        // If it's an array, consider it a list of commands
        } else if (Array.isArray(data.route)) {
            this.router.navigate(data.route);

        // Bad payload type
        } else {
            throw Error(`Invalid PluginPortEventNavigationRequest.route type (${typeof data.route})`);
        }
    };

    /** Handle ReloadPrincipalRequest port message. */
    private readonly handlePE_ReloadPrincipalRequest: PluginPortEventHandler<PluginPortEventReloadPrincipalRequest> = () =>
        this.authSvc.update();

    /**
     * Handle RaiseNoticeRequest port message. The notice's key is scoped with the plugin's ID, which keeps plugins' keys
     * from colliding; it's no security boundary, since a plugin runs in this very document and could reach any notice
     * by other means. The message is sanitised, since the notice renders it as HTML. A notice the host can't show is
     * refused, and so is a new one beyond MaxNoticesPerPlugin. A modal one is the plugin's to retract: one that can't be
     * closed blocks the app until it does, or until its port closes.
     */
    private readonly handlePE_RaiseNoticeRequest: PluginPortEventHandler<PluginPortEventRaiseNoticeRequest> = (data, respond, ctx) => {
        const key = this.scopedKey(ctx, data.key);
        const ok = !!key && isValidNotice(data) && !this.isNoticeQuotaFull(ctx, key);
        if (ok) {
            this.noticeSvc.raise({
                key,
                revision:    data.revision,
                severity:    data.severity,
                placement:   data.placement,
                lifetime:    data.lifetime,
                dismissal:   data.dismissal,
                title:       data.title,
                messageHtml: data.message ? this.sanitizer.sanitize(SecurityContext.HTML, data.message) ?? '' : undefined,
                messageId:   data.messageId,
                errorCode:   data.errorCode,
                details:     data.details,
                error:       data.error,
                progress:    data.progress,
                // Pick the fields one by one: a plugin's action can only navigate
                actions:     data.actions?.map(({label, route, primary}) => ({label, route, primary})),
            });
            ctx.noticeKeys.add(key);
        }
        if (data.requestId) {
            respond(data.requestId, undefined, ok ? undefined : 'unsupported');
        }
    };

    /** Handle RetractNoticeRequest port message. */
    private readonly handlePE_RetractNoticeRequest: PluginPortEventHandler<PluginPortEventRetractNoticeRequest> = (data, respond, ctx) => {
        const key = this.scopedKey(ctx, data.key);
        if (key) {
            this.noticeSvc.retract(key);
            ctx.noticeKeys.delete(key);
        }
        if (data.requestId) {
            respond(data.requestId, undefined, key ? undefined : 'unsupported');
        }
    };

    /**
     * Handle ConfirmRequest port message. The dialog renders its content as trusted HTML, which a plugin's message
     * isn't, so it's sanitised first.
     */
    private readonly handlePE_ConfirmRequest: PluginPortEventHandler<PluginPortEventConfirmRequest> = (data, respond) =>
        this.dialogSvc.confirm(
                this.sanitizer.sanitize(SecurityContext.HTML, data.message) ?? '',
                data.actionLabel,
                {title: data.title, actionType: data.actionType, icon: ConfirmIcons[data.icon ?? 'warning']})
            .then(confirmed => respond<PluginPortConfirmResponse>(data.requestId, {confirmed}));

    /** Map of port event handlers by type. */
    private readonly PortEventHandlers: Record<PluginPortEventKind, PluginPortEventHandler<any>> = {
        [PluginPortEventKind.NavigationRequest]:      this.handlePE_NavigationRequest,
        [PluginPortEventKind.ReloadPrincipalRequest]: this.handlePE_ReloadPrincipalRequest,
        [PluginPortEventKind.ConfirmRequest]:         this.handlePE_ConfirmRequest,
        [PluginPortEventKind.RaiseNoticeRequest]:     this.handlePE_RaiseNoticeRequest,
        [PluginPortEventKind.RetractNoticeRequest]:   this.handlePE_RetractNoticeRequest,
    };

    constructor() {
        // Subscribe to window message events carrying a port
        fromEvent<MessageEvent>(window, 'message', {capture: false})
            .pipe(
                // Only accept valid messages
                filter(e => this.validateIncomingEvent(e)),
                // Only matters in tests: the root injector lives as long as the app does, but TestBed destroys it
                // after each test, while the window listener would otherwise remain
                takeUntilDestroyed())
            .subscribe(e => {
                // Add requested subscriptions
                const p = e.ports[0];
                this.addSubscriptions(e.data, p);
                // Install a listener on the port to monitor incoming messages
                this.listenOnPort(p, {pluginId: e.data.pluginId, noticeKeys: new Set()});
            });
    }

    /**
     * Validate the given incoming message event.
     * @private
     */
    private validateIncomingEvent(e: MessageEvent<PluginEventPayload>): e is MessageEvent<PluginEventPayload> {
        // Plugins run as scripts in this very document, so a message posted by any other window (an opener, a parent
        // frame, a popup) isn't from a plugin, whatever it claims
        return e.source === window && e.origin === location.origin &&
            // Only handle valid subscription request messages
            typeof e.data === 'object' && e.data?.kind === PluginEventKind.SubRequest &&
            // From a plugin that names itself, and is one the instance is configured with
            typeof e.data.pluginId === 'string' && this.isKnownPlugin(e.data.pluginId) &&
            // With at least one subscription kind
            e.data.subscriptionKinds?.length > 0 &&
            // With one port
            e.ports.length === 1;
    }

    /**
     * Whether a plugin with the given ID is configured on the instance. PluginService knows the same, but it's the one
     * instantiating this service, so the config is consulted directly. Until the app is initialised no plugin is known,
     * and the plugin config isn't there to say otherwise (nor is any plugin loaded yet).
     * @private
     */
    private isKnownPlugin(id: string): boolean {
        try {
            return !!id && !!this.configSvc.pluginConfig.plugins?.some(p => p.id === id);
        } catch {
            return false;
        }
    }

    /**
     * Register new subscriptions for the provided recipient.
     * @private
     */
    private addSubscriptions(payload: PluginEventPayload, port: MessagePort) {
        // Make a 'typed' sender routine for the recipient port
        const sender: MessageSender<any> = msg => port.postMessage(msg);

        // Iterate the requested subscriptions
        payload.subscriptionKinds.forEach(sk => {
            switch (sk) {
                case PluginSubscriptionKind.AuthStatus:
                    this.addAuthStatusSubscription(sender);
                    break;
                case PluginSubscriptionKind.DomainEvents:
                    this.addDomainEventSubscription(sender);
                    break;
                default:
                    throw Error(`Unknown PluginSubscriptionKind: '${sk}'`);
            }
        });
    }

    /**
     * Register new subscription for auth status.
     * @private
     */
    private addAuthStatusSubscription(sender: MessageSender<Principal | undefined>) {
        effect(
            () => sender({
                kind:             PluginEventKind.SubEmission,
                subscriptionKind: PluginSubscriptionKind.AuthStatus,
                data:             this.principalSvc.principal(),
            }),
            {injector: this.injector});
    }

    /**
     * Register new subscription for domain events.
     * @private
     */
    private addDomainEventSubscription(sender: MessageSender<DomainEvent>) {
        this.domainEventSvc.events
            .subscribe(data => sender({kind: PluginEventKind.SubEmission, subscriptionKind: PluginSubscriptionKind.DomainEvents, data}));
    }

    /**
     * Whether the plugin already has as many notices as it may, so that the notice with the given key, unless it's one
     * of them (and so would be replaced), can't be added. Counted across all of the plugin's ports.
     */
    private isNoticeQuotaFull(ctx: PortContext, key: string): boolean {
        const keys = this.noticeSvc.keysWithPrefix(`${ctx.pluginId}:`);
        return !keys.includes(key) && keys.length >= MaxNoticesPerPlugin;
    }

    /**
     * Key of a plugin's notice as the host keeps it, or undefined if the key is empty.
     */
    private scopedKey(ctx: PortContext, key: unknown): string | undefined {
        return typeof key === 'string' && key ? `${ctx.pluginId}:${key}` : undefined;
    }

    /**
     * Install a listener on the port to monitor incoming messages.
     */
    private listenOnPort(port: MessagePort, ctx: PortContext) {
        // Make a responder routine for the port
        const respond: PluginPortResponder = (requestId, data, error) =>
            port.postMessage({kind: PluginEventKind.Response, requestId, data, error} satisfies ComentarioPortResponsePayload<unknown>);

        fromEvent<MessageEvent<PluginPortEventBase | PluginPortEventRequest>>(port, 'message', {capture: false})
            .subscribe(e => {
                // Try to find the appropriate handler, then handle the event
                const handler = this.PortEventHandlers[e.data.kind];
                if (handler) {
                    handler(e.data, respond, ctx);

                // Fail an unknown request right away, so that the plugin doesn't wait for a response forever
                } else if ('requestId' in e.data && typeof e.data.requestId === 'string') {
                    respond(e.data.requestId, undefined, 'unsupported');
                }
            });
        port.start();

        // Retract what the plugin raised through the port once the port closes. That only happens when the plugin
        // closes its end or that end is collected, which a plugin living as long as this document normally never lets
        // happen: its notices then stay until it retracts them, or until the page is reloaded
        fromEvent(port, 'close').subscribe(() => {
            ctx.noticeKeys.forEach(k => this.noticeSvc.retract(k));
            ctx.noticeKeys.clear();
        });
    }
}
