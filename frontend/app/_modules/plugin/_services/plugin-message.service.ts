import { effect, inject, Injector, SecurityContext, Service } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { fromEvent } from 'rxjs';
import { filter } from 'rxjs/operators';
import { AuthService } from '../../../_services/auth.service';
import { faCircleInfo, faCircleQuestion, faExclamationTriangle, IconDefinition } from '@fortawesome/free-solid-svg-icons';
import { ComentarioPortEventPayload, ComentarioPortResponseError, ComentarioPortResponsePayload, PluginEventKind, PluginEventPayload, PluginPortConfirmResponse, PluginPortEventBase, PluginPortEventConfirmRequest, PluginPortEventKind, PluginPortEventNavigationRequest, PluginPortEventReloadPrincipalRequest, PluginPortEventRequest, PluginPortEventShowToastRequest, PluginSubscriptionKind } from '../_models/messaging';
import { Principal } from '../../../../generated-api';
import { ToastInitProps, ToastService } from '../../../_services/toast.service';
import { DomainEventService } from '../../manage/_services/domain-event.service';
import { DomainEvent } from '../../manage/_models/domain-event';
import { PrincipalService } from '../../../_services/principal.service';
import { DialogService } from '../../manage/_services/dialog.service';

type MessageSender<T> = (msg: ComentarioPortEventPayload<T>) => void;
type PluginPortResponder = <T>(requestId: string, data?: T, error?: ComentarioPortResponseError) => void;
type PluginPortEventHandler<T extends PluginPortEventBase> = (data: T, respond: PluginPortResponder) => void;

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
    private readonly toastSvc       = inject(ToastService);
    private readonly domainEventSvc = inject(DomainEventService);
    private readonly dialogSvc      = inject(DialogService);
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

    /** Handle ShowToastRequest port message. */
    private readonly handlePE_ShowToastRequest: PluginPortEventHandler<PluginPortEventShowToastRequest> = data =>
        this.toastSvc.add(data as ToastInitProps);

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
        [PluginPortEventKind.ShowToastRequest]:       this.handlePE_ShowToastRequest,
        [PluginPortEventKind.ConfirmRequest]:         this.handlePE_ConfirmRequest,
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
                this.listenOnPort(p);
            });
    }

    /**
     * Validate the given incoming message event.
     * @private
     */
    private validateIncomingEvent(e: MessageEvent<PluginEventPayload>): e is MessageEvent<PluginEventPayload> {
        // Only handle valid subscription request messages
        return typeof e.data === 'object' && e.data.kind === PluginEventKind.SubRequest &&
            // With at least one subscription kind
            e.data.subscriptionKinds?.length > 0 &&
            // With one port
            e.ports.length === 1;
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
     * Install a listener on the port to monitor incoming messages.
     */
    private listenOnPort(port: MessagePort) {
        // Make a responder routine for the port
        const respond: PluginPortResponder = (requestId, data, error) =>
            port.postMessage({kind: PluginEventKind.Response, requestId, data, error} satisfies ComentarioPortResponsePayload<unknown>);

        fromEvent<MessageEvent<PluginPortEventBase | PluginPortEventRequest>>(port, 'message', {capture: false})
            .subscribe(e => {
                // Try to find the appropriate handler, then handle the event
                const handler = this.PortEventHandlers[e.data.kind];
                if (handler) {
                    handler(e.data, respond);

                // Fail an unknown request right away, so that the plugin doesn't wait for a response forever
                } else if ('requestId' in e.data && typeof e.data.requestId === 'string') {
                    respond(e.data.requestId, undefined, 'unsupported');
                }
            });
        port.start();
    }
}
