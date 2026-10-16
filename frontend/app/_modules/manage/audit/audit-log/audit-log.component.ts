import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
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
    /** ID shared by the entries recorded within one request or task. */
    correlationId: string;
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

/** Valid correlation ID filter: a UUID, possibly surrounded by whitespace, which the filter dialog trims. */
const CorrelationIdPattern = /^\s*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*$/i;

/** Empty filter. */
const EmptyFilter: AuditLogFilter = {
    pluginId: '',
    action: '',
    correlationId: '',
    objectType: '',
    outcome: '',
    method: '',
    from: '',
    to: '',
};

/**
 * The audit log of the whole instance, for superusers. The filter is made up of criteria picked one at a time from the
 * "Filter" dropdown and shown as removable tags. Besides, the log can be narrowed down to an actor, an object, or a
 * domain with query parameters, which is how other pages link to it; these are shown as tags, too. A correlation ID
 * given in the query, which is how an entry links to the others of its request, replaces the filter and the narrowing
 * down instead, so that every entry of the request shows.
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

    /** Correlation ID to filter the log by, from the query, which then takes the place of the filter. */
    readonly correlationId = input<string>();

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

    readonly filterModel = signal<AuditLogFilter>({...EmptyFilter});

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
        const correlationId = CorrelationIdPattern.test(f.correlationId) ? f.correlationId.trim() : undefined;
        return before => this.api.auditList(
            f.pluginId || undefined,
            action,
            this.actorUserId(),
            objectType || undefined,
            objectId,
            this.domainId(),
            f.outcome || undefined,
            correlationId,
            f.method || undefined,
            AuditLogComponent.dayStart(f.from, 0),
            AuditLogComponent.dayStart(f.to, 1),
            before);
    });

    readonly ActionFilterPattern  = ActionFilterPattern;
    readonly CorrelationIdPattern = CorrelationIdPattern;
    readonly Paths = Paths;

    constructor() {
        // A correlation ID in the query becomes the whole filter, and leaves the query, so that the filter can be edited
        effect(() => {
            const id = this.correlationId();
            if (id && CorrelationIdPattern.test(id)) {
                untracked(() => {
                    this.filterModel.set({...EmptyFilter, correlationId: id.trim()});
                    void this.router.navigate(
                        [],
                        {queryParams: {correlationId: null}, queryParamsHandling: 'merge', replaceUrl: true});
                });
            }
        });
    }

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
