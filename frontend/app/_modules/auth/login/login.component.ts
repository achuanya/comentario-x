import { Component, inject, signal } from '@angular/core';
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
    ],
})
export class LoginComponent {

    private readonly router    = inject(Router);
    private readonly authSvc   = inject(AuthService);
    private readonly noticeSvc = inject(NoticeService);

    submitting = processingStatus();

    readonly Paths = Paths;

    readonly loginModel = signal({email: '', password: ''});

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

        // Submit the form
        await this.submitting.runAsync(this.authSvc.login(form.email().value(), form.password().value()));

        // Redirect to saved URL or the dashboard on success
        await this.router.navigateByUrl(this.authSvc.afterLoginRedirectUrl || Paths.manage.dashboard);
    }
}

