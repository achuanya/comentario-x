import { Component, computed, inject, input } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { ApiGeneralService, AttrEditRequest } from '../../../../../generated-api';
import { Paths } from '../../../../_utils/consts';
import { resValue } from '../../../../_utils/resource';
import { AuthService } from '../../../../_services/auth.service';
import { PrincipalService } from '../../../../_services/principal.service';
import { SpinnerDirective } from '../../../tools/_directives/spinner.directive';
import { NoticeComponent } from '../../../tools/notice/notice.component';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AttributeEditComponent } from '../../attribute-edit/attribute-edit.component';

/**
 * Page for a superuser's direct edit of a user's attributes.
 */
@Component({
    selector: 'app-user-attrs-edit',
    templateUrl: './user-attrs-edit.component.html',
    imports: [
        SpinnerDirective,
        NoticeComponent,
        NoticeOutletComponent,
        AttributeEditComponent,
    ],
})
export class UserAttrsEditComponent {

    private readonly router    = inject(Router);
    private readonly api       = inject(ApiGeneralService);
    private readonly authSvc   = inject(AuthService);
    private readonly principal = inject(PrincipalService).principal;

    /** ID of the user whose attributes to edit. */
    readonly id = input.required<string>();

    /** Resource for the user in question. */
    readonly rsUser = rxResource({
        params: () => ({id: this.id()}),
        stream: ({params}) => this.api.userGet(params.id),
    });

    /** User in question. */
    readonly user = computed(() => resValue(this.rsUser)?.user);

    /** The user's attributes. */
    readonly attributes = computed(() => resValue(this.rsUser)?.attributes as Record<string, string> | undefined);

    /** Function applying the edit. */
    readonly update = (req: AttrEditRequest) => this.api.userAttrsUpdate(this.id(), req);

    /**
     * Go back to the user's properties once the edit has been applied, reloading the principal if that's the user.
     */
    async updated() {
        if (this.id() === this.principal()?.id) {
            this.authSvc.update();
        }
        await this.router.navigate([Paths.manage.users, this.id()]);
    }
}
