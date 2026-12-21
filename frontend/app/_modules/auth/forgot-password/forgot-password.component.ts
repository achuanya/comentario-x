import { Component, inject, signal, viewChild } from '@angular/core';
import { FieldTree, form, FormField, FormRoot } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { processingStatus } from '../../../_utils/processing-status';
import { NoticeService } from '../../../_services/notice.service';
import { ApiGeneralService } from '../../../../generated-api';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { Schemas } from '../../../_utils/schemas';
import { ValidationErrorsDirective } from '../../tools/validation-errors/validation-errors.directive';
import { SubmitFormDirective } from '../../tools/_directives/submit-form.directive';
import { NoticeOutletComponent } from '../../tools/notice-outlet/notice-outlet.component';
import { CaptchaComponent, CaptchaNotSolvedError } from '../captcha/captcha.component';

/** A UUID, such as a domain ID. */
const REGEX_UUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;

@Component({
    selector: 'app-forgot-password',
    templateUrl: './forgot-password.component.html',
    imports: [
        SpinnerDirective,
        FormRoot,
        FormField,
        ValidationErrorsDirective,
        SubmitFormDirective,
        NoticeOutletComponent,
        CaptchaComponent,
    ],
})
export class ForgotPasswordComponent {

    private readonly route     = inject(ActivatedRoute);
    private readonly router    = inject(Router);
    private readonly noticeSvc = inject(NoticeService);
    private readonly api       = inject(ApiGeneralService);

    readonly submitting = processingStatus();

    /** CAPTCHA protecting the request, if required. */
    readonly captcha = viewChild.required(CaptchaComponent);

    readonly forgotPasswordModel = signal({email: ''});

    readonly forgotPasswordForm = form(
        this.forgotPasswordModel,
        path => Schemas.email(path.email),
        {submission: {action: f => this.submit(f)}});

    /**
     * Form submit action routine.
     */
    async submit(form: FieldTree<ReturnType<typeof this.forgotPasswordModel>>) {
        // If the user came from a website's login dialog, pass its domain on so that the email mentions that website.
        // Ignore anything that isn't an ID, as the user can't do anything about it
        const domainId = this.route.snapshot.queryParamMap.get('domain') ?? '';
        const body = {...form().value(), ...(REGEX_UUID.test(domainId) ? {domainId} : {})};

        // Submit the reset request, solving a CAPTCHA if required
        try {
            await this.submitting.run(this.captcha().run((captcha, context) =>
                this.api.authPwdResetSendEmail(body, captcha, undefined, undefined, {context})));
        } catch (e) {
            // The user has to solve the challenge first, which the CAPTCHA component tells them
            if (e instanceof CaptchaNotSolvedError) {
                return;
            }
            throw e;
        }

        // Add a success notice, to be read on the page the user goes to
        this.noticeSvc.success({messageId: 'pwd-reset-email-sent', carryOver: true});

        // Go home
        await this.router.navigate(['/']);
    }
}
