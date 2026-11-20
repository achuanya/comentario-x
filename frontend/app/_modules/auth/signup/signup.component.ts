import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FieldTree, form, FormField, FormRoot } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faCheck } from '@fortawesome/free-solid-svg-icons';
import { processingStatus } from '../../../_utils/processing-status';
import { Paths } from '../../../_utils/consts';
import { ConfigService } from '../../../_services/config.service';
import { ApiGeneralService, Principal } from '../../../../generated-api';
import { NoticeService } from '../../../_services/notice.service';
import { InstanceConfigItemKey } from '../../../_models/config';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { FederatedLoginComponent } from '../federated-login/federated-login.component';
import { Schemas } from '../../../_utils/schemas';
import { ValidationErrorsDirective } from '../../tools/validation-errors/validation-errors.directive';
import { PasswordInputDirective } from '../../tools/password-input/password-input.directive';
import { SubmitFormDirective } from '../../tools/_directives/submit-form.directive';
import { NoticeComponent } from '../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../tools/notice-outlet/notice-outlet.component';
import { CaptchaComponent, CaptchaNotSolvedError } from '../captcha/captcha.component';

@Component({
    selector: 'app-signup',
    templateUrl: './signup.component.html',
    imports: [
        FaIconComponent,
        RouterLink,
        SpinnerDirective,
        FederatedLoginComponent,
        FormRoot,
        FormField,
        ValidationErrorsDirective,
        PasswordInputDirective,
        SubmitFormDirective,
        NoticeComponent,
        NoticeOutletComponent,
        CaptchaComponent,
    ],
})
export class SignupComponent {

    private readonly router    = inject(Router);
    private readonly api       = inject(ApiGeneralService);
    private readonly noticeSvc = inject(NoticeService);
    private readonly cfgSvc    = inject(ConfigService);

    readonly isComplete = signal(false);
    readonly signupAllowed = computed<boolean>(() => !!this.cfgSvc.dynamicConfig()?.get(InstanceConfigItemKey.authSignupEnabled)?.val);

    readonly Paths = Paths;
    readonly submitting = processingStatus();

    readonly signupModel = signal({email: '', password: '', name: ''});

    readonly signupForm = form(
        this.signupModel,
        path => {
            Schemas.email(path.email);
            Schemas.strongPassword(path.password);
            Schemas.fullName(path.name);
        },
        {submission: {action: f => this.submit(f)}},
    );

    /** CAPTCHA protecting the sign-up, if required. */
    readonly captcha = viewChild.required(CaptchaComponent);

    readonly tosUrl     = this.cfgSvc.staticConfig.termsOfServiceUrl;
    readonly privacyUrl = this.cfgSvc.staticConfig.privacyPolicyUrl;

    // Icons
    readonly faCheck = faCheck;

    /**
     * Form submit action routine.
     */
    async submit(form: FieldTree<ReturnType<typeof this.signupModel>>) {
        // Remove any page notices
        this.noticeSvc.clear();

        // Submit the form, solving a CAPTCHA if required
        let r: Principal;
        try {
            r = await this.submitting.run(this.captcha().run((captcha, context) =>
                this.api.authSignup(form().value(), captcha, undefined, undefined, {context})));
        } catch (e) {
            // The user has to solve the challenge first, which the CAPTCHA component tells them
            if (e instanceof CaptchaNotSolvedError) {
                return;
            }
            throw e;
        }

        // If there's no confirmation email expected, redirect the user to login at once
        if (r.isConfirmed) {
            await this.router.navigate([Paths.auth.login]);
            return;
        }

        // Show the info message otherwise
        this.isComplete.set(true);
    }
}
