import { Component, computed, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { ApiGeneralService, AuditOutcome } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { ViewFilterSortService } from '../../../../_services/view-filter-sort.service';
import { Paths } from '../../../../_utils/consts';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../audit-entry-list/audit-entry-list.component';
import { FilterCriterionComponent, FilterOption } from '../../list-filter/filter-criterion/filter-criterion.component';
import { FilterSelectorComponent } from '../../list-filter/filter-selector.component';
import { FilterTagComponent } from '../../list-filter/filter-tag/filter-tag.component';
import { FilterTagsComponent } from '../../list-filter/filter-tags/filter-tags.component';
import { AuditObjectTypePipe } from '../_pipes/audit-object-type.pipe';
import { AuditOutcomePipe } from '../_pipes/audit-outcome.pipe';

/** Authentication method recorded with sign-ins and sign-ups. */
type AuditLogMethod = 'local' | 'sso' | 'federated';

/** Criteria used to filter the log. */
interface AuditLogFilter {
    /** ID of the plugin that recorded the entries, 'none' for Comentario itself, or empty for any. */
    pluginId: string;
    /** Action name, or its beginning ending with a dot. */
    action: string;
    /** Type of the object acted on. */
    objectType: string;
    /** Outcome of the action. */
    outcome: AuditOutcome | '';
    /** Authentication method recorded with sign-ins and sign-ups. */
    method: AuditLogMethod | '';
    /** Earliest day of the entries, as YYYY-MM-DD. */
    from: string;
    /** Latest day of the entries, as YYYY-MM-DD. */
    to: string;
}

/** Query parameter narrowing the log down. */
type AuditLogQueryParam = 'actorUserId' | 'objectType' | 'objectId' | 'domainId';

/** Valid action filter: an action name, or its beginning ending with a dot. */
const ActionFilterPattern = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*\.?$/;

/**
 * The audit log of the whole instance, for superusers. The filter is made up of criteria picked one at a time from the
 * "Filter" dropdown and shown as removable tags. Besides, the log can be narrowed down to an actor, an object, or a
 * domain with query parameters, which is how other pages link to it; these are shown as tags, too.
 */
@Component({
    selector: 'app-audit-log',
    templateUrl: './audit-log.component.html',
    imports: [
        AuditEntryListComponent,
        AuditObjectTypePipe,
        FilterCriterionComponent,
        FilterSelectorComponent,
        FilterTagComponent,
        FilterTagsComponent,
        NoticeOutletComponent,
    ],
})
export class AuditLogComponent {

    private readonly api      = inject(ApiGeneralService);
    private readonly router   = inject(Router);
    private readonly plugins = inject(ConfigService).pluginConfig.plugins ?? [];

    /** ID of the acting user to narrow the log down to, from the query. */
    readonly actorUserId = input<string>();

    /** Type of the object to narrow the log down to, from the query. Only applies along with objectId. */
    readonly objectType = input<string>();

    /** ID of the object to narrow the log down to, from the query. */
    readonly objectId = input<string>();

    /** ID of the domain to narrow the log down to, from the query. */
    readonly domainId = input<string>();

    /** Sources the log can be filtered by: Comentario itself ('none' for no plugin) and the loaded plugins. */
    readonly sourceOptions: FilterOption[] = [
        {value: 'none', label: $localize`Comentario`},
        ...this.plugins.map(p => ({value: p.id, label: p.id})),
    ];

    /** Object types the log can be filtered by. */
    readonly objectTypeOptions: FilterOption[] = Object.entries(AuditObjectTypePipe.NAMES).map(([value, label]) => ({value, label}));

    /** Outcomes the log can be filtered by. */
    readonly outcomeOptions: FilterOption[] = Object.values(AuditOutcome)
        .map(value => ({value, label: new AuditOutcomePipe().transform(value)}));

    /** Authentication methods the log can be filtered by. */
    readonly methodOptions: FilterOption[] = [
        {value: 'local',     label: $localize`Local`},
        {value: 'sso',       label: $localize`Single Sign-On`},
        {value: 'federated', label: $localize`Federated`},
    ];

    readonly filterModel = signal<AuditLogFilter>({pluginId: '', action: '', objectType: '', outcome: '', method: '', from: '', to: ''});

    /** Debounced filter. */
    readonly filter = inject(ViewFilterSortService).filterSignal<AuditLogFilter>('auditLog', this.filterModel);

    /** Source of the entries, made from the filter. */
    readonly source = computed<AuditEntrySource>(() => {
        const f = this.filter();
        const objectId = this.objectId();

        // An object given in the query overrides the type in the filter. An invalid action (it can only come from the
        // storage) is left out
        const objectType = objectId ? this.objectType() : f.objectType;
        const action = ActionFilterPattern.test(f.action) ? f.action : undefined;
        return before => this.api.auditList(
            f.pluginId || undefined,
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

    readonly ActionFilterPattern = ActionFilterPattern;
    readonly Paths = Paths;

    /**
     * Remove the given parameters of the narrowing down from the query.
     */
    async removeQuery(...params: AuditLogQueryParam[]) {
        await this.router.navigate([], {
            queryParams:         Object.fromEntries(params.map(p => [p, null])),
            queryParamsHandling: 'merge',
        });
    }

    /**
     * Remove the narrowing down given in the query.
     */
    async clearQuery() {
        await this.removeQuery('actorUserId', 'objectType', 'objectId', 'domainId');
    }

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
