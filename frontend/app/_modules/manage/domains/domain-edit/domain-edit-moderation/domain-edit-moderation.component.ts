import { Component, input } from '@angular/core';
import { DomainModNotifyPolicy } from '../../../../../../generated-api';
import { ModeratorNotifyPolicyPipe } from '../../../_pipes/moderator-notify-policy.pipe';
import { FieldTree, FormField } from '@angular/forms/signals';
import { DomainEditModel } from '../domain-edit-model';
import { ValidationErrorsDirective } from '../../../../tools/validation-errors/validation-errors.directive';
import { NoticeComponent } from '../../../../tools/notice/notice.component';

@Component({
    selector: 'app-domain-edit-moderation',
    templateUrl: './domain-edit-moderation.component.html',
    imports: [
        NoticeComponent,
        ModeratorNotifyPolicyPipe,
        FormField,
        ValidationErrorsDirective,
    ],
})
export class DomainEditModerationComponent {

    /** Domain settings field tree. */
    readonly fieldTree = input.required<FieldTree<DomainEditModel>>();

    /** All available moderator notification policies. */
    readonly modNotifyPolicies = Object.values(DomainModNotifyPolicy);
}
