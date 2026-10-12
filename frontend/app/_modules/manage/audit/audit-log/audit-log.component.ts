import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { disabled, form, FormField, pattern } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, AuditOutcome } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { ViewFilterSortService } from '../../../../_services/view-filter-sort.service';
import { Paths } from '../../../../_utils/consts';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../audit-entry-list/audit-entry-list.component';
import { AuditObjectTypePipe } from '../_pipes/audit-object-type.pipe';
import { AuditOutcomePipe } from '../_pipes/audit-outcome.pipe';

/** Criteria used to filter the log. */
interface AuditLogFilter {
    /** Source of the entries: 'host', 'plugin:<ID>', or empty for any. */
    source: string;
    /** Action name, or its beginning ending with a dot. */
    action: string;
    /** Type of the object acted on. */
    objectType: string;
    /** Outcome of the action. */
    outcome: AuditOutcome | '';
    /** Authentication method recorded with sign-ins and sign-ups. */
    method: 'local' | 'sso' | 'federated' | '';
    /** Earliest day of the entries, as YYYY-MM-DD. */
    from: string;
    /** Latest day of the entries, as YYYY-MM-DD. */
    to: string;
}

/** Valid action filter: an action name, or its beginning ending with a dot. */
const ActionFilterPattern = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*\.?$/;

/**
 * The audit log of the whole instance, for superusers. Besides the filter form, the log can be narrowed down to an
 * actor, an object, or a domain with query parameters, which is how other pages link to it.
 */
@Component({
    selector: 'app-audit-log',
    templateUrl: './audit-log.component.html',
    imports: [
        AuditEntryListComponent,
        AuditObjectTypePipe,
        AuditOutcomePipe,
        FaIconComponent,
        FormField,
        NoticeOutletComponent,
        RouterLink,
    ],
})
export class AuditLogComponent {

    private readonly api = inject(ApiGeneralService);

    /** ID of the acting user to narrow the log down to, from the query. */
    readonly actorUserId = input<string>();

    /** Type of the object to narrow the log down to, from the query. Only applies along with objectId. */
    readonly objectType = input<string>();

    /** ID of the object to narrow the log down to, from the query. */
    readonly objectId = input<string>();

    /** ID of the domain to narrow the log down to, from the query. */
    readonly domainId = input<string>();

    /** IDs of the loaded plugins, which can be picked as a source. */
    readonly pluginIds = (inject(ConfigService).pluginConfig.plugins ?? []).map(p => p.id);

    /** Object types the log can be filtered by. */
    readonly objectTypes = Object.keys(AuditObjectTypePipe.NAMES);

    /** Outcomes the log can be filtered by. */
    readonly outcomes = Object.values(AuditOutcome);

    readonly filterModel = signal<AuditLogFilter>({source: '', action: '', objectType: '', outcome: '', method: '', from: '', to: ''});

    readonly filterForm = form(this.filterModel, p => {
        pattern(p.action, ActionFilterPattern);
        // An object given in the query takes the place of the object type
        disabled(p.objectType, {when: () => !!this.objectId()});
    });

    /** Debounced filter. */
    readonly filter = inject(ViewFilterSortService).filterSignal<AuditLogFilter>('auditLog', this.filterModel);

    /** Source of the entries, made from the filter. */
    readonly source = computed<AuditEntrySource>(() => {
        const f = this.filter();
        const objectId = this.objectId();

        // An object given in the query overrides the type in the form. An invalid action is left out until it's fixed
        const objectType = objectId ? this.objectType() : f.objectType;
        const action = ActionFilterPattern.test(f.action) ? f.action : undefined;
        return before => this.api.auditList(
            f.source || undefined,
            action,
            this.actorUserId(),
            objectType || undefined,
            objectId,
            this.domainId(),
            f.outcome || undefined,
            f.method || undefined,
            AuditLogComponent.dayStart(f.from, 0),
            AuditLogComponent.dayStart(f.to, 1),
            before);
    });

    readonly Paths = Paths;

    // Icons
    readonly faXmark = faXmark;

    /**
     * Return the start of the given day in local time, shifted by the given number of days, as an ISO string, or
     * undefined if there's no valid day.
     */
    static dayStart(day: string, shiftDays: number): string | undefined {
        const d = day ? new Date(`${day}T00:00:00`) : undefined;
        if (!d || Number.isNaN(d.getTime())) {
            return undefined;
        }
        d.setDate(d.getDate() + shiftDays);
        return d.toISOString();
    }
}
