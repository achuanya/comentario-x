import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { FaIconComponent } from '@fortawesome/angular-fontawesome';
import { faChevronDown, faPuzzlePiece } from '@fortawesome/free-solid-svg-icons';
import { AuditEntry } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { PrincipalService } from '../../../../_services/principal.service';
import { Paths } from '../../../../_utils/consts';
import { paged, resValue } from '../../../../_utils/resource';
import { DatetimePipe } from '../../_pipes/datetime.pipe';
import { AuditActorKindPipe } from '../_pipes/audit-actor-kind.pipe';
import { AuditAudiencePipe } from '../_pipes/audit-audience.pipe';
import { AuditObjectTypePipe } from '../_pipes/audit-object-type.pipe';
import { AuditOutcomePipe } from '../_pipes/audit-outcome.pipe';
import { ListFooterComponent } from '../../../tools/list-footer/list-footer.component';
import { LoaderDirective } from '../../../tools/loaders/loader.directive';
import { CopyTextDirective } from '../../../tools/_directives/copy-text.directive';

/**
 * Function fetching the page of audit entries that follows the entry with the given ID, or the first page if the ID is
 * undefined.
 */
export type AuditEntrySource = (before?: string) => Observable<{entries?: AuditEntry[]}>;

/**
 * Format a value from an audit entry's details for display.
 */
const formatValue = (v: unknown): string => typeof v === 'string' ? v : (JSON.stringify(v) ?? '');

/** Change to a single field, as an audit entry's details record it. */
interface AuditChange {
    key:  string;
    old?: unknown;
    new?: unknown;
}

/** Audit entry, prepared for display. */
interface AuditEntryRow {
    entry:       AuditEntry;
    /** Route to the acting user, if they can be linked to. */
    actorLink?:  any[];
    /** Route to the object acted on, if it can be linked to. */
    objectLink?: any[];
    /** Field changes from the details. */
    changes:     AuditChange[];
    /** Details other than the changes, with their values formatted. */
    details:     {key: string; value: string}[];
}

/**
 * List of audit log entries, newest first, each expanding to its details. Pages through the entries itself, using the
 * provided source.
 */
@Component({
    selector: 'app-audit-entry-list',
    templateUrl: './audit-entry-list.component.html',
    imports: [
        AuditActorKindPipe,
        AuditAudiencePipe,
        AuditObjectTypePipe,
        AuditOutcomePipe,
        DatetimePipe,
        FaIconComponent,
        ListFooterComponent,
        LoaderDirective,
        RouterLink,
        CopyTextDirective,
    ],
})
export class AuditEntryListComponent {

    private readonly configSvc = inject(ConfigService);
    private readonly principal = inject(PrincipalService).principal;

    /** Source of the entries: function returning an Observable with `entries`. A new source starts the list anew. */
    readonly source = input.required<AuditEntrySource>();

    /** Optional maximum number of entries to display. When set, no more entries can be loaded. */
    readonly limit = input<number>();

    /** ID of the entry the requested page follows: the last one loaded so far, or undefined for the first page. */
    readonly before = linkedSignal<AuditEntrySource, string | undefined>({source: this.source, computation: () => undefined});

    /** Resource for the last requested page of entries. */
    readonly rsEntriesPage = rxResource({
        params:       () => ({source: this.source(), before: this.before()}),
        stream:       ({params}) => params.source(params.before),
        defaultValue: {entries: []},
    });

    /** Loaded list of entries. */
    readonly entries = paged(this.rsEntriesPage.snapshot, computed(() => this.before() ? 2 : 1), v => v.entries);

    /** Loaded entries prepared for display, up to the limit. */
    readonly rows = computed<AuditEntryRow[]>(() => {
        const es = this.entries();
        const limit = this.limit();
        const isSuper = !!this.principal()?.isSuperuser;
        return (limit ? es.slice(0, limit) : es).map(e => this.toRow(e, isSuper));
    });

    /** Whether there are more entries to load. */
    readonly canLoadMore = computed(() => !this.limit() && this.configSvc.canLoadMore(resValue(this.rsEntriesPage)?.entries));

    /** Format a value from an entry's details for display. */
    readonly formatValue = formatValue;

    readonly Paths = Paths;

    /** IDs of the entries whose details are expanded. */
    readonly expanded = signal<ReadonlySet<string>>(new Set());

    // Icons
    readonly faChevronDown = faChevronDown;
    readonly faPuzzlePiece = faPuzzlePiece;

    loadMore() {
        const es = this.entries();
        if (es.length) {
            this.before.set(es[es.length - 1].id);
        }
    }

    /**
     * Expand or collapse the details of the entry with the given ID.
     */
    toggle(id: string | undefined) {
        if (id) {
            this.expanded.update(s => {
                const r = new Set(s);
                if (!r.delete(id)) {
                    r.add(id);
                }
                return r;
            });
        }
    }

    private toRow(entry: AuditEntry, isSuper: boolean): AuditEntryRow {
        // Split the details into field changes and the rest
        const {changes, ...rest} = (entry.details ?? {}) as {changes?: AuditChange[]} & Record<string, unknown>;
        return {
            entry,
            actorLink:  isSuper && entry.actorExists && entry.actorUserId ? [Paths.manage.users, entry.actorUserId] : undefined,
            objectLink: this.objectLink(entry, isSuper),
            changes:    Array.isArray(changes) ? changes : [],
            details:    Object.entries(rest).map(([key, v]) => ({key, value: formatValue(v)})),
        };
    }

    /**
     * Return a route to the object the given entry is about, provided it still exists and the current user can view it.
     */
    private objectLink(e: AuditEntry, isSuper: boolean): any[] | undefined {
        // Only the objects Comentario knows can be linked to, which are the only ones reported to exist, whoever
        // recorded the entry
        if (!e.objectExists || !e.objectId) {
            return undefined;
        }
        switch (e.objectType) {
            case 'user':
                return isSuper ? [Paths.manage.users, e.objectId] : undefined;
            case 'domain':
                return [Paths.manage.domains, e.objectId];
            case 'page':
                return e.domainExists ? [Paths.manage.domains, e.domainId, 'pages', e.objectId] : undefined;
            case 'comment':
                return e.domainExists ? [Paths.manage.domains, e.domainId, 'comments', e.objectId] : undefined;
            case 'webhook':
                return e.domainExists ? [Paths.manage.domains, e.domainId, 'webhooks', e.objectId] : undefined;
        }
        return undefined;
    }
}
