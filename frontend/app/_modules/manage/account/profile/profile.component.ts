import { Component, computed, effect, ElementRef, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { disabled, FieldTree, form, FormField, FormRoot, hidden, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faAngleDown, faCopy, faPencil, faSkullCrossbones, faTrashAlt } from '@fortawesome/free-solid-svg-icons';
import { NgbCollapseModule, NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { processingStatus } from '../../../../_utils/processing-status';
import { AuthService } from '../../../../_services/auth.service';
import { ApiGeneralService, CurUserUpdateRequest } from '../../../../../generated-api';
import { NoticeService } from '../../../../_services/notice.service';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { Paths } from '../../../../_utils/consts';
import { Utils } from '../../../../_utils/utils';
import { ConfigService } from '../../../../_services/config.service';
import { InstanceConfigItemKey } from '../../../../_models/config';
import { CopyTextDirective } from '../../../tools/_directives/copy-text.directive';
import { UserAvatarComponent } from '../../../tools/user-avatar/user-avatar.component';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';
import { ConfirmDirective } from '../../../tools/_directives/confirm.directive';
import { PrincipalService } from '../../../../_services/principal.service';
import { Schemas } from '../../../../_utils/schemas';
import { ValidationErrorsDirective } from '../../../tools/validation-errors/validation-errors.directive';
import { PasswordInputDirective } from '../../../tools/password-input/password-input.directive';
import { SubmitFormDirective } from '../../../tools/_directives/submit-form.directive';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../../audit/audit-entry-list/audit-entry-list.component';

@Component({
    selector: 'app-profile',
    imports: [
        ConfirmDirective,
        CopyTextDirective,
        FaIconComponent,
        NgbCollapseModule,
        NgbTooltipModule,
        PluginPlugComponent,
        RouterLink,
        SpinnerDirective,
        UserAvatarComponent,
        FormField,
        FormRoot,
        ValidationErrorsDirective,
        PasswordInputDirective,
        SubmitFormDirective,
        NoticeOutletComponent,
        AuditEntryListComponent,
    ],
    templateUrl: './profile.component.html',
})
export class ProfileComponent {

    private readonly router       = inject(Router);
    private readonly authSvc      = inject(AuthService);
    private readonly principalSvc = inject(PrincipalService);
    private readonly noticeSvc    = inject(NoticeService);
    private readonly api          = inject(ApiGeneralService);
    private readonly cfgSvc       = inject(ConfigService);

    private readonly avatarFileInput = viewChild<ElementRef<HTMLInputElement>>('avatarFileInput');

    /** Whether the avatar has been changed by the user. */
    readonly avatarChanged = signal(false);

    /** Whether the "Danger zone" is collapsed. */
    isDangerZoneCollapsed = true;

    /** Currently authenticated principal. */
    readonly principal = this.principalSvc.principal;

    /** Timestamp of the last principal update. */
    readonly principalUpdated = this.principalSvc.updatedTime;

    /** Whether the current user is a federated one. */
    readonly isFederatedUser = computed<boolean>(() => !this.principal()?.isLocal);

    /** Selected (but not yet uploaded) avatar image. */
    avatarFile?: File | null;

    /** Route to send the user to for changing their email. If undefined, email change by the user isn't possible. */
    readonly updateEmailRoute = computed(() => {
        const p = this.principal();
        // Email update is only possible when the user is local
        if (p?.isLocal) {
            // User can edit email themselves
            if (this.cfgSvc.dynamicConfig()?.get(InstanceConfigItemKey.authEmailUpdateEnabled)?.val) {
                return Paths.manage.account.email;

                // User is a superuser
            } else if (p.isSuperuser) {
                return [Paths.manage.users, p.id!, 'edit'];
            }
        }

        // Email change isn't possible
        return undefined;
    });

    /**
     * Source of the audit entries about the user's account, such as sign-ins and password changes. Starts anew whenever
     * the principal is updated, which saving the profile does.
     */
    readonly securitySource = computed<AuditEntrySource>(() =>
        Utils.dependentValue(before => this.api.curUserAuditList(before), this.principalUpdated));

    /** UI plugs destined for the profile page. */
    readonly plugs = inject(PluginService).uiPlugsForLocation('profile');

    /** UI plugs destined for the delete-account section. */
    readonly deletePlugs = inject(PluginService).uiPlugsForLocation('profile.delete');

    /** Available interface languages. */
    readonly languages = this.cfgSvc.staticConfig.uiLanguages || [];

    /** Processing statuses. */
    readonly saving          = processingStatus();
    readonly deleting        = processingStatus();
    readonly settingGravatar = processingStatus();

    readonly profileModel = linkedSignal(() => {
        const p = this.principal();
        return {
            email:       p?.email ?? '',
            name:        p?.name ?? '',
            websiteUrl:  p?.websiteUrl ?? '',
            newPassword: '',
            curPassword: '',
            langId:      p?.langId ?? this.cfgSvc.staticConfig.defaultLangId,
        };
    });

    readonly profileForm = form(
        this.profileModel,
        path => {
            // Email: always disabled
            disabled(path.email);

            // Name: disabled for federated
            Schemas.fullName(path.name);
            disabled(path.name, {when: this.isFederatedUser});

            // Website URL: disabled for federated
            Schemas.url(path.websiteUrl, false);
            disabled(path.websiteUrl, {when: this.isFederatedUser});

            // Preferred language
            required(path.langId);

            // New password: hidden for federated
            Schemas.strongPassword(path.newPassword, false);
            hidden(path.newPassword, {when: this.isFederatedUser});

            // Current password: hidden for federated, disabled unless New password is given
            Schemas.password(path.curPassword);
            hidden(path.curPassword, {when: this.isFederatedUser});
            disabled(path.curPassword, {when: ({valueOf}) => !valueOf(path.newPassword)});
        },
        {submission: {action: f => this.submit(f)}});

    // Delete profile confirmation dialog

    /** Delete profile data model. */
    readonly deleteProfileModel = signal({agreed: false, deleteComments: false, purgeComments: false});

    /** Delete profile confirmation form. */
    readonly deleteConfirmationForm = form(this.deleteProfileModel, path => {
        required(path.agreed);
        disabled(path.purgeComments, {when: ({valueOf}) => !valueOf(path.deleteComments)});
    });

    readonly Paths = Paths;

    // Icons
    readonly faAngleDown       = faAngleDown;
    readonly faCopy            = faCopy;
    readonly faPencil          = faPencil;
    readonly faSkullCrossbones = faSkullCrossbones;
    readonly faTrashAlt        = faTrashAlt;

    constructor() {
        // Make sure the current user's language is also on the list, event if it's not directly supported (in which
        // case a reasonable fallback will be used)
        effect(() => {
            const p = this.principal();
            if (p && !this.languages.some(l => l.id === p.langId)) {
                this.languages.splice(0, 0, {id: p.langId, nameNative: p.langId});
            }
        });
    }

    async deleteAccount() {
        // Run deletion with the API
        const vals = this.deleteProfileModel();
        const r = await this.deleting.run(this.api.authDeleteProfile(vals));

        // Remove the principal and update the authentication status
        this.principalSvc.setPrincipal(undefined);

        // Confirm the deletion in a modal notice, which stays over the home page until closed
        this.noticeSvc.raise({
            placement: 'modal',
            severity:  'success',
            title:     $localize`Account deleted`,
            messageId: 'account-deleted',
            details:   vals.deleteComments ? $localize`${r.countDeletedComments} comments have been deleted` : undefined,
        });

        // Navigate to the home page
        await this.router.navigate(['/']);
    }

    /**
     * Form submit action routine.
     */
    async submit(form: FieldTree<ReturnType<typeof this.profileModel>>) {
        // Update profile/avatar
        await this.saving.run(
            Promise.all([this.saveProfile(form), this.saveAvatar()]),
            {done: 'data-saved'});

        // Reset form status
        this.profileForm().reset();

        // Reset avatar status
        this.clearAvatar(false, false);

        // Update the logged-in principal
        this.authSvc.update();
    }

    uploadAvatar() {
        this.avatarFileInput()?.nativeElement.click();
    }

    async downloadGravatar() {
        // Trigger a Gravatar download on the backend
        await this.settingGravatar.run(this.api.curUserSetAvatarFromGravatar());

        // Reset avatar status
        this.clearAvatar(false, false);

        // Reload the principal with the new avatar
        this.authSvc.update();
    }

    removeAvatar() {
        this.clearAvatar(true, !!this.principal()?.hasAvatar);
    }

    avatarSelected() {
        // Get the file
        const files = this.avatarFileInput()?.nativeElement.files;
        const f = files && files.length > 0 ? files[0] : undefined;

        // Verify its format and size
        if (f && f.type !== 'image/jpeg' && f.type !== 'image/png') {
            this.noticeSvc.error('invalid-avatar-format');
        } else if (f && f.size > 1024 * 1024) {
            this.noticeSvc.error('invalid-avatar-size');
        } else {
            this.avatarFile = f;
            this.avatarChanged.set(true);
        }
    }

    /**
     * Remove the current avatar, optionally marking it as changed
     * @private
     */
    private clearAvatar(forceRemove: boolean, changed: boolean) {
        this.avatarFile = forceRemove ? null : undefined;
        this.avatarFileInput()!.nativeElement.value = '';
        this.avatarChanged.set(changed);
    }

    /**
     * Submit the user's avatar change, if any, to the backend.
     */
    private async saveAvatar(): Promise<void> {
        // Only save the avatar if it's changed
        return this.avatarChanged() ?
            firstValueFrom(this.api.curUserSetAvatar(this.avatarFile ?? undefined)) :
            Promise.resolve();
    }

    /**
     * Submit the user's profile to the backend.
     */
    private saveProfile(form: FieldTree<ReturnType<typeof this.profileModel>>): Promise<void> {
        const v = form().value();
        const dto: CurUserUpdateRequest = {
            langId: v.langId,
        };
        if (!this.isFederatedUser()) {
            dto.name        = v.name;
            dto.websiteUrl  = v.websiteUrl;
            if (v.newPassword) {
                dto.newPassword = v.newPassword;
                dto.curPassword = v.curPassword;
            }
        }
        return firstValueFrom(this.api.curUserUpdate(dto));
    }
}
