import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { form, FormField, FormRoot, pattern, required } from '@angular/forms/signals';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { ApiGeneralService, AuditOutcome } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { ViewFilterSortService } from '../../../../_services/view-filter-sort.service';
import { Paths } from '../../../../_utils/consts';
import { NoticeOutletComponent } from '../../../tools/notice-outlet/notice-outlet.component';
import { AuditEntryListComponent, AuditEntrySource } from '../audit-entry-list/audit-entry-list.component';
import { AuditObjectTypePipe } from '../_pipes/audit-object-type.pipe';
import { AuditOutcomePipe } from '../_pipes/audit-outcome.pipe';

/** Authentication method recorded with sign-ins and sign-ups. */
type AuditLogMethod = 'local' | 'sso' | 'federated';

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
    method: AuditLogMethod | '';
    /** Earliest day of the entries, as YYYY-MM-DD. */
    from: string;
    /** Latest day of the entries, as YYYY-MM-DD. */
    to: string;
}

/** Criterion of the filter. */
type AuditLogCriterion = keyof AuditLogFilter;

/** Criterion being added to the filter, along with its value. */
interface AuditLogNewCriterion {
    criterion: AuditLogCriterion;
    value: string;
}

/** Valid action filter: an action name, or its beginning ending with a dot. */
const ActionFilterPattern = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*\.?$/;

/**
 * The audit log of the whole instance, for superusers. The filter is made up of criteria added one at a time and shown
 * as removable tags. Besides, the log can be narrowed down to an actor, an object, or a domain with query parameters,
 * which is how other pages link to it; these are shown as tags, too.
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
        FormRoot,
        NoticeOutletComponent,
        RouterLink,
    ],
})
export class AuditLogComponent {

    private readonly api = inject(ApiGeneralService);

    private readonly objectTypePipe = new AuditObjectTypePipe();
    private readonly outcomePipe = new AuditOutcomePipe();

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

    /** Names of the criteria, in the order they're offered and shown. */
    readonly criterionNames: Record<AuditLogCriterion, string> = {
        source:     $localize`Source`,
        action:     $localize`Action`,
        objectType: $localize`Object type`,
        outcome:    $localize`Outcome`,
        method:     $localize`Authentication`,
        from:       $localize`From`,
        to:         $localize`To`,
    };

    /** Names of the authentication methods. */
    readonly methodNames: Record<AuditLogMethod, string> = {
        local:     $localize`Local`,
        sso:       $localize`Single Sign-On`,
        federated: $localize`Federated`,
    };

    /** Authentication methods the log can be filtered by. */
    readonly methods = Object.keys(this.methodNames) as AuditLogMethod[];

    /** Criteria that can be added to the filter. An object given in the query takes the place of the object type. */
    readonly criteria = computed(() =>
        (Object.keys(this.criterionNames) as AuditLogCriterion[]).filter(c => c !== 'objectType' || !this.objectId()));

    readonly filterModel = signal<AuditLogFilter>({source: '', action: '', objectType: '', outcome: '', method: '', from: '', to: ''});

    /** Criteria set in the filter, in the order of criterionNames. */
    readonly filterCriteria = computed(() => {
        const f = this.filterModel();
        return this.criteria().filter(c => f[c]);
    });

    readonly newCriterionModel = signal<AuditLogNewCriterion>({criterion: 'source', value: ''});

    readonly newCriterionForm = form(
        this.newCriterionModel,
        p => {
            required(p.value);
            pattern(p.value, ActionFilterPattern, {when: ({valueOf}) => valueOf(p.criterion) === 'action'});
        },
        {submission: {action: async f => this.addCriterion(f().value())}});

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
    readonly faPlus  = faPlus;
    readonly faXmark = faXmark;

    /**
     * Name the value of the given criterion in the filter.
     */
    valueName(c: AuditLogCriterion): string {
        const v = this.filterModel()[c];
        switch (c) {
            case 'source':
                return v === 'host' ? $localize`Comentario` : v.replace(/^plugin:/, '');
            case 'objectType':
                return this.objectTypePipe.transform(v);
            case 'outcome':
                return this.outcomePipe.transform(v);
            case 'method':
                return this.methodNames[v as AuditLogMethod] ?? v;
        }
        return v;
    }

    /**
     * Start over the value of the criterion being added, because a value for one criterion makes no sense for another.
     */
    resetNewValue() {
        this.newCriterionForm.value().reset('');
    }

    /**
     * Add the given criterion to the filter, replacing its current value, if any.
     */
    addCriterion(nc: AuditLogNewCriterion) {
        this.filterModel.update(f => ({...f, [nc.criterion]: nc.value}));
        this.resetNewValue();
    }

    /**
     * Remove the given criterion from the filter.
     */
    removeCriterion(c: AuditLogCriterion) {
        this.filterModel.update(f => ({...f, [c]: ''}));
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
