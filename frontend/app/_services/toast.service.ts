import { inject, Injector, Service } from '@angular/core';
import { Router } from '@angular/router';
import { NoticeInit } from '../_models/notice';
import { NoticeService } from './notice.service';
import { AuthService } from './auth.service';
import { Paths } from '../_utils/consts';
import { Utils } from '../_utils/utils';

/** Toast initialisation properties. */
export interface ToastInitProps {
    /** Notification severity. */
    readonly severity?: 'info' | 'success' | 'warning' | 'error';
    /** Optional message ID, like 'this-fish-cannot-be-fried'. */
    readonly messageId?: string;
    /** Optional message text. Must be provided if `messageId` isn't specified. */
    readonly message?: string;
    /** Optional HTTP error code. */
    readonly errorCode?: number;
    /** Optional details. */
    readonly details?: string;
    /** Optional error object. */
    readonly error?: any;
    /** Whether to keep the toast upon the first upcoming route change. */
    readonly keepOnRouteChange?: boolean;
}

/**
 * Service for showing toasts for the user. Toasts are now page notices: this is an adapter onto NoticeService, kept
 * until the callers move over to it.
 * @deprecated Use NoticeService.
 */
@Service()
export class ToastService {

    private readonly injector  = inject(Injector);
    private readonly noticeSvc = inject(NoticeService);

    /**
     * Remove all toasts.
     */
    clear(): void {
        this.noticeSvc.clear('page');
    }

    /**
     * Add an info toast.
     * @param propsOrMsgId Toast properties or message ID.
     */
    info(propsOrMsgId: ToastInitProps | string): void {
        this.noticeSvc.info(this.toNotice(propsOrMsgId));
    }

    /**
     * Add a success toast.
     * @param propsOrMsgId Toast properties or message ID.
     */
    success(propsOrMsgId: ToastInitProps | string): void {
        this.noticeSvc.success(this.toNotice(propsOrMsgId));
    }

    /**
     * Add a warning toast.
     * @param propsOrMsgId Toast properties or message ID.
     */
    warning(propsOrMsgId: ToastInitProps | string): void {
        this.noticeSvc.warning(this.toNotice(propsOrMsgId));
    }

    /**
     * Add an error toast.
     * @param propsOrMsgId Toast properties or message ID.
     */
    error(propsOrMsgId: ToastInitProps | string): void {
        this.noticeSvc.error(this.toNotice(propsOrMsgId));
    }

    /**
     * Add a toast of the severity given in the properties (info if none).
     * @param props Toast properties.
     */
    add(props: ToastInitProps): void {
        switch (props.severity) {
            case 'success': return this.success(props);
            case 'warning': return this.warning(props);
            case 'error':   return this.error(props);
            default:        return this.info(props);
        }
    }

    /**
     * Convert toast properties into notice ones.
     */
    private toNotice(propsOrMsgId: ToastInitProps | string): NoticeInit {
        if (typeof propsOrMsgId === 'string') {
            return {messageId: propsOrMsgId};
        }
        // Pick the fields one by one, since a plugin's request carries others
        const {messageId, message, errorCode, details, error, keepOnRouteChange} = propsOrMsgId;
        return {
            messageId,
            message,
            errorCode,
            details,
            error,
            carryOver: keepOnRouteChange,
            // A 401 meaning the user isn't logged in calls for logging in (again)
            actions:   errorCode && Utils.isUnauthenticated(errorCode, messageId) ?
                [{label: $localize`Log in`, primary: true, callback: () => this.goLogin()}] :
                undefined,
        };
    }

    /**
     * Navigate to the login page, remembering the current URL as a return route.
     */
    private goLogin(): void {
        // Resolved on click: the HTTP error interceptor injects this service, and AuthService makes HTTP calls
        const router = this.injector.get(Router);
        this.injector.get(AuthService).afterLoginRedirectUrl = router.url;
        router.navigate([Paths.auth.login]);
    }
}
