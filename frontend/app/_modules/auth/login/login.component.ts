import { Component, inject, signal, viewChild } from '@angular/core';
import { FieldTree, form, FormField, FormRoot } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../_services/auth.service';
import { Paths } from '../../../_utils/consts';
import { processingStatus } from '../../../_utils/processing-status';
import { NoticeService } from '../../../_services/notice.service';
import { SpinnerDirective } from '../../tools/_directives/spinner.directive';
import { FederatedLoginComponent } from '../federated-login/federated-login.component';
import { Schemas } from '../../../_utils/schemas';
import { PasswordInputDirective } from '../../tools/password-input/password-input.directive';
import { ValidationErrorsDirective } from '../../tools/validation-errors/validation-errors.directive';
import { SubmitFormDirective } from '../../tools/_directives/submit-form.directive';
import { NoticeOutletComponent } from '../../tools/notice-outlet/notice-outlet.component';
import { CaptchaComponent, CaptchaNotSolvedError } from '../captcha/captcha.component';

@Component({
    selector: 'app-login',
    templateUrl: './login.component.html',
    imports: [
        SpinnerDirective,
        RouterLink,
        FederatedLoginComponent,
        FormRoot,
        FormField,
        PasswordInputDirective,
        ValidationErrorsDirective,
        SubmitFormDirective,
        NoticeOutletComponent,
        CaptchaComponent,
    ],
})
export class LoginComponent {

    private readonly router    = inject(Router);
    private readonly authSvc   = inject(AuthService);
    private readonly noticeSvc = inject(NoticeService);

    submitting = processingStatus();

    readonly Paths = Paths;

    readonly loginModel = signal({email: '', password: ''});

    /** CAPTCHA protecting the login, if the server asks for one. */
    readonly captcha = viewChild.required(CaptchaComponent);

    readonly loginForm = form(
        this.loginModel,
        path => {
            Schemas.email(path.email);
            Schemas.password(path.password);
        },
        {submission: {action: f => this.submit(f)}});

    constructor() {
        // If there's the 'confirmed' parameter in the URL, display a notice
        if (inject(ActivatedRoute).snapshot.queryParamMap.has('confirmed')) {
            this.noticeSvc.success('email-confirmed');
        }
    }

    /**
     * Form submit action routine.
     */
    async submit(form: FieldTree<ReturnType<typeof this.loginModel>>) {
        // Remove any page notices
        this.noticeSvc.clear();

        // Submit the form, solving a CAPTCHA if the server asks for one
        const email = form.email().value();
        const password = form.password().value();
        try {
            await this.submitting.run(this.captcha().run((captcha, context) => this.authSvc.login(email, password, captcha, context)));
        } catch (e) {
            // The user has to solve the challenge first, which the CAPTCHA component tells them
            if (e instanceof CaptchaNotSolvedError) {
                return;
            }
            throw e;
        }

        // Redirect to saved URL or the dashboard on success
        await this.router.navigateByUrl(this.authSvc.afterLoginRedirectUrl || Paths.manage.dashboard);
    }
}

