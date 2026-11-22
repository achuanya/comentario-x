import { afterRenderEffect, Component, computed, DestroyRef, ElementRef, inject, input, signal, untracked, viewChild } from '@angular/core';
import { HttpContext, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom, isObservable, Observable } from 'rxjs';
import { ApiGeneralService } from '../../../../generated-api';
import { ConfigService } from '../../../_services/config.service';
import { CaptchaUtils } from '../../../_utils/captcha';
import { CaptchaDemand, CaptchaErrorIds, CaptchaScripts, isVisibleCaptcha, PowSolver, RenderingCaptchaApi, runWithCaptcha } from '../../../../../shared/captcha';
import { NoticeService } from '../../../_services/notice.service';
import { HTTP_ERROR_IGNORED_IDS } from '../../../_services/http-error-handler.interceptor';

/**
 * Action in the Administration UI that can be protected by a CAPTCHA. Login is only protected once the account has had
 * a number of failed attempts, which the server tells by asking for a solution.
 */
export type AdminCaptchaAction = 'signup' | 'passwordReset' | 'login';

/**
 * Error thrown when a submission can't go ahead because the CAPTCHA isn't solved: the user has yet to solve the visible
 * challenge, or solving failed. Either has already been reported to the user, so the error needs no further handling.
 */
export class CaptchaNotSolvedError extends Error {
    constructor(reason: string) {
        super(`CAPTCHA not solved: ${reason}`);
    }
}

/**
 * Component protecting a form submission with a CAPTCHA, if the instance requires one for the given action, or the
 * server asks for one. A visible challenge (Turnstile, hCaptcha, reCAPTCHA v2) is rendered in place; proof of work and
 * reCAPTCHA v3 are solved on submission. The component renders nothing when no CAPTCHA is required.
 */
@Component({
    selector: 'app-captcha',
    templateUrl: './captcha.component.html',
    host: {
        '[class.d-block]': 'isVisible() || loadFailed()',
        '[class.mb-3]':    'isVisible() || loadFailed()',
    },
})
export class CaptchaComponent {

    private readonly api    = inject(ApiGeneralService);
    private readonly cfgSvc = inject(ConfigService);
    private readonly noticeSvc = inject(NoticeService);

    /** Action the form performs. */
    readonly action = input.required<AdminCaptchaAction>();

    /** CAPTCHA the server has asked to solve, though the configuration doesn't list the action (login). */
    private readonly demanded = signal<CaptchaDemand | undefined>(undefined);

    /** CAPTCHA protecting the action, undefined if there's none. */
    readonly info = computed<CaptchaDemand | undefined>(() => {
        const d = this.demanded();
        if (d) {
            return d;
        }
        const c = this.cfgSvc.captcha();
        return c?.actions.includes(this.action()) ? c : undefined;
    });

    /** Whether the challenge is a visible one, which the user has to solve before submitting. */
    readonly isVisible = computed(() => isVisibleCaptcha(this.info()?.provider));

    /** Whether a submission was attempted before the visible challenge was solved. */
    readonly incomplete = signal(false);

    /** Whether the provider's script failed to load. */
    readonly loadFailed = signal(false);

    /** Container for the visible challenge. */
    private readonly container = viewChild<ElementRef<HTMLElement>>('container');

    /** Solution of the visible challenge, if it's solved. */
    private readonly token = signal<string | undefined>(undefined);

    /** Rendered visible challenge, if any. */
    private widget?: {api: RenderingCaptchaApi; id: string};

    /** Whether the visible challenge has been rendered or is being rendered. */
    private rendering = false;

    constructor() {
        // Render the visible challenge once there's a container for it
        afterRenderEffect(() => {
            const el = this.container()?.nativeElement;
            const info = this.info();
            if (el && info && !this.rendering) {
                this.rendering = true;
                untracked(() => this.renderWidget(el, info));
            }
        });

        // Remove the challenge on destroy
        inject(DestroyRef).onDestroy(() => {
            if (this.widget) {
                try {
                    this.widget.api.remove(this.widget.id);
                } catch {
                    // Already gone
                }
            }
        });
    }

    /**
     * Solve the challenge, if the action requires one, run the given request with the solution, and reset the challenge
     * afterwards, as every solution is only good once. If the server asks for a solution, or refuses the one sent, a
     * challenge is solved and the request is run once more. Throws a CaptchaNotSolvedError if the user has yet to
     * solve the visible challenge, or solving fails, both of which it reports to the user.
     * @param request Function running the request with the solution, or undefined if no CAPTCHA is required, and an
     * HTTP context for the request, if it needs one.
     */
    run<T>(request: (captcha: string | undefined, context?: HttpContext) => Observable<T> | Promise<T>): Promise<T> {
        return runWithCaptcha<T>({
            listed: this.info() !== undefined,
            solve:  demand => {
                // The server names the CAPTCHA to solve: for a visible challenge, the user has to solve it and resubmit
                if (demand) {
                    this.demanded.set(demand);
                }
                return this.solve();
            },
            run: async (captcha, holdBack) => {
                try {
                    const r = request(captcha, holdBack ? new HttpContext().set(HTTP_ERROR_IGNORED_IDS, CaptchaErrorIds) : undefined);
                    return await (isObservable(r) ? firstValueFrom(r) : r);
                } finally {
                    this.reset();
                }
            },
            isCaptchaError: e => e instanceof HttpErrorResponse && CaptchaErrorIds.includes(e.error?.id),
            demandOf:       e => CaptchaUtils.demandedCaptcha(e),
            report:         e => {
                const err = e as HttpErrorResponse;
                this.noticeSvc.error({messageId: err.error?.id, errorCode: err.status, details: err.error?.details, error: err});
            },
        });
    }

    /**
     * Obtain a solution, or undefined if no CAPTCHA is required, reporting a failure to the user.
     */
    private async solve(): Promise<string | undefined> {
        try {
            return await this.doSolve();
        } catch (e) {
            if (e instanceof CaptchaNotSolvedError) {
                throw e;
            }
            // Solving failed in the browser: the provider's script may not have loaded, or the challenge couldn't be
            // obtained or solved. An HTTP error has been reported by the error handler already
            console.error(e);
            if (!(e instanceof HttpErrorResponse)) {
                this.noticeSvc.error({messageId: 'captcha-failed', error: e});
            }
            throw new CaptchaNotSolvedError('solving failed');
        }
    }

    /**
     * Obtain a solution, or undefined if no CAPTCHA is required.
     */
    private async doSolve(): Promise<string | undefined> {
        const info = this.info();
        switch (info?.provider) {
            case undefined:
                return undefined;

            case 'pow':
                return PowSolver.solve(await firstValueFrom(this.api.authCaptchaChallenge(this.action())));

            case 'recaptcha3':
                return CaptchaScripts.recaptcha3Token(info.siteKey ?? '', this.action());

            default: {
                const t = this.token();
                if (!t) {
                    this.incomplete.set(true);
                    throw new CaptchaNotSolvedError('challenge not completed');
                }
                return t;
            }
        }
    }

    /**
     * Discard the current solution, letting the visible challenge issue a new one.
     */
    private reset() {
        this.token.set(undefined);
        if (this.widget) {
            this.widget.api.reset(this.widget.id);
        }
    }

    /**
     * Load the provider's script and render the visible challenge in the given element.
     */
    private async renderWidget(el: HTMLElement, info: CaptchaDemand) {
        const provider = info.provider;
        if (!isVisibleCaptcha(provider)) {
            return;
        }
        let api: RenderingCaptchaApi;
        try {
            api = await CaptchaScripts.renderingApi(provider, info.siteKey ?? '');
        } catch (e) {
            console.error(e);
            this.loadFailed.set(true);
            return;
        }
        const id = api.render(el, {
            sitekey:            info.siteKey,
            // Only Turnstile knows of actions, the others ignore it
            ...provider === 'turnstile' ? {action: this.action()} : {},
            'callback':         (t: string) => {
                this.token.set(t);
                this.incomplete.set(false);
            },
            'expired-callback': () => this.token.set(undefined),
            'error-callback':   () => {
                this.token.set(undefined);
                // Tell Turnstile the error is handled: it retries by itself
                return true;
            },
        });
        if (id !== undefined) {
            this.widget = {api, id};
        }
    }
}
