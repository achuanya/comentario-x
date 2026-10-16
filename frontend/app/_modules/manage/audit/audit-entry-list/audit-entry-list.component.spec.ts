import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuditEntry, Principal } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { PrincipalService } from '../../../../_services/principal.service';
import { mockProvider } from '../../../../_testing/_mocks';
import { provideLanguage } from '../../../../../environments/languages';
import { AuditEntryListComponent, AuditEntrySource } from './audit-entry-list.component';

describe('AuditEntryListComponent', () => {

    let fixture: ComponentFixture<AuditEntryListComponent>;
    let component: AuditEntryListComponent;
    let el: HTMLElement;
    const principal = signal<Principal | undefined>(undefined);

    const entry = (id: string, props?: Partial<AuditEntry>): AuditEntry => ({
        id,
        createdTime: '2026-10-10T12:00:00Z',
        action:      'user.ban',
        outcome:     'success',
        actorKind:   'user',
        actorName:   'Ada Admin <ada@example.com>',
        actorUserId: 'actor-id',
        objectType:  'user',
        objectId:    'object-id',
        objectName:  'ursula@example.com',
        message:     `Message ${id}`,
        ...props,
    });

    /** Make a source serving the given pages, keyed by the ID they follow ('' for the first one), recording its calls. */
    const pagedSource = (pages: Record<string, AuditEntry[]>) => {
        const calls: (string | undefined)[] = [];
        const src: AuditEntrySource = before => {
            calls.push(before);
            return of({entries: pages[before ?? ''] ?? []});
        };
        return {src, calls};
    };

    const render = (source: AuditEntrySource, limit?: number) => {
        fixture.componentRef.setInput('source', source);
        fixture.componentRef.setInput('limit', limit);
        fixture.detectChanges();
    };

    const messages = () => Array.from(el.querySelectorAll('.audit-entry-message')).map(e => e.textContent?.trim());

    beforeEach(async () => {
        principal.set(undefined);
        await TestBed.configureTestingModule({
            imports: [AuditEntryListComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                // Two entries make a full page here
                mockProvider(ConfigService, {canLoadMore: (d?: any[]) => (d?.length ?? 0) >= 2}),
                mockProvider(PrincipalService, {principal}),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(AuditEntryListComponent);
        component = fixture.componentInstance;
        el = fixture.nativeElement;
    });

    it('renders the entries, falling back to the action without a message', () => {
        render(() => of({entries: [entry('1'), entry('2', {message: ''})]}));
        expect(messages()).toEqual(['Message 1', 'user.ban']);
    });

    it('marks entries that weren\'t a success, and those recorded by a plugin', () => {
        render(() => of({entries: [entry('1'), entry('2', {outcome: 'denied'}), entry('3', {outcome: 'failed', pluginId: 'acme'})]}));
        const rows = el.querySelectorAll('.audit-entry');
        expect(rows[0].querySelector('.audit-entry-outcome')).toBeNull();
        expect(rows[1].querySelector('.audit-entry-outcome')?.textContent?.trim()).toBe('Denied');
        expect(rows[2].querySelector('.audit-entry-outcome')?.textContent?.trim()).toBe('Failed');
        expect(rows[2].querySelector('.audit-entry-source')?.textContent?.trim()).toBe('acme');
        expect(rows[0].querySelector('.audit-entry-source')).toBeNull();
    });

    it('names a system and an anonymous actor', () => {
        render(() => of({entries: [entry('1', {actorKind: 'system', actorName: ''}), entry('2', {actorKind: 'anonymous', actorName: ''})]}));
        const actors = Array.from(el.querySelectorAll('.audit-entry-actor')).map(e => e.textContent?.trim());
        expect(actors).toEqual(['System', 'Anonymous']);
    });

    it('names a deleted user, whose name has been scrubbed', () => {
        render(() => of({entries: [
            entry('1', {actorName: '', objectName: ''}),
            entry('2', {objectType: 'domain', objectName: ''}),
        ]}));
        const texts = (cls: string) => Array.from(el.querySelectorAll(cls)).map(e => e.textContent?.replace(/\s+/g, ' ').trim());
        expect(texts('.audit-entry-actor')).toEqual(['Deleted user', 'Ada Admin <ada@example.com>']);
        // Only a user is told as deleted: another object without a name is just that
        const objects = texts('.audit-entry-object');
        expect(objects[0]).toContain('Deleted user');
        expect(objects[1]).not.toContain('Deleted user');
    });

    it('loads the next page after the last entry loaded', () => {
        const {src, calls} = pagedSource({'': [entry('1'), entry('2')], '2': [entry('3')]});
        render(src);
        expect(component.canLoadMore()).toBe(true);

        component.loadMore();
        fixture.detectChanges();
        expect(calls).toEqual([undefined, '2']);
        expect(messages()).toEqual(['Message 1', 'Message 2', 'Message 3']);
        expect(component.canLoadMore()).toBe(false);
    });

    it('starts anew with a new source', () => {
        render(pagedSource({'': [entry('1'), entry('2')], '2': [entry('3')]}).src);
        component.loadMore();
        fixture.detectChanges();

        const {src, calls} = pagedSource({'': [entry('9')]});
        render(src);
        expect(calls).toEqual([undefined]);
        expect(messages()).toEqual(['Message 9']);
    });

    it('displays no more than the limit, and offers no more to load', () => {
        render(pagedSource({'': [entry('1'), entry('2'), entry('3')]}).src, 2);
        expect(messages()).toEqual(['Message 1', 'Message 2']);
        expect(component.canLoadMore()).toBe(false);
    });

    describe('links', () => {

        const links = (e: AuditEntry) => {
            render(() => of({entries: [e]}));
            return component.rows()[0];
        };

        it('links users to superusers only', () => {
            const e = entry('1', {actorExists: true, objectExists: true});
            expect(links(e).actorLink).toBeUndefined();
            expect(links(e).objectLink).toBeUndefined();

            principal.set({isSuperuser: true});
            expect(links(e).actorLink).toEqual(['/manage/users', 'actor-id']);
            expect(links(e).objectLink).toEqual(['/manage/users', 'object-id']);
        });

        it('links nothing that no longer exists', () => {
            principal.set({isSuperuser: true});
            const r = links(entry('1', {actorExists: false, objectExists: false}));
            expect(r.actorLink).toBeUndefined();
            expect(r.objectLink).toBeUndefined();
        });

        it('links domain objects within their domain', () => {
            const e = (objectType: string, domainExists: boolean) =>
                entry('1', {objectType, objectExists: true, domainId: 'domain-id', domainExists});
            expect(links(e('domain',  true)).objectLink) .toEqual(['/manage/domains', 'object-id']);
            expect(links(e('comment', true)).objectLink) .toEqual(['/manage/domains', 'domain-id', 'comments', 'object-id']);
            expect(links(e('webhook', true)).objectLink) .toEqual(['/manage/domains', 'domain-id', 'webhooks', 'object-id']);
            expect(links(e('comment', false)).objectLink).toBeUndefined();
        });

        it('links a plugin\'s entry about an object Comentario knows', () => {
            principal.set({isSuperuser: true});
            expect(links(entry('1', {pluginId: 'acme', objectType: 'domain', objectExists: true})).objectLink)
                .toEqual(['/manage/domains', 'object-id']);
        });

        it('links no object of a plugin\'s own type', () => {
            principal.set({isSuperuser: true});
            expect(links(entry('1', {pluginId: 'acme', objectType: 'widget', objectExists: true})).objectLink).toBeUndefined();
        });
    });

    it('links a correlation ID to the entries of its request', () => {
        render(() => of({entries: [entry('1', {correlationId: '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b'}), entry('2')]}));
        el.querySelectorAll<HTMLButtonElement>('.audit-entry-toggle').forEach(b => b.click());
        fixture.detectChanges();
        const links = el.querySelectorAll<HTMLAnchorElement>('.audit-entry-correlation-link');
        expect(links.length).toBe(1);
        expect(links[0].getAttribute('href')).toBe('/manage/audit?correlationId=0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b');
    });

    describe('details', () => {

        beforeEach(() => render(() => of({entries: [
            entry('1', {
                ip:      '10.0.0.0',
                details: {
                    changes: [{key: 'name', old: 'Ann', new: 'Anna'}, {key: 'password'}],
                    deleteComments: true,
                    host:           'example.com',
                },
            }),
        ]})));

        const toggle = () => {
            el.querySelector<HTMLButtonElement>('.audit-entry-toggle')!.click();
            fixture.detectChanges();
        };

        it('are collapsed initially', () => {
            expect(el.querySelector('.audit-entry-details')).toBeNull();
            expect(el.querySelector('.audit-entry-toggle')!.getAttribute('aria-expanded')).toBe('false');
        });

        it('expand and collapse', () => {
            toggle();
            expect(el.querySelector('.audit-entry-details')).toBeTruthy();
            expect(el.querySelector('.audit-entry-toggle')!.getAttribute('aria-expanded')).toBe('true');
            toggle();
            expect(el.querySelector('.audit-entry-details')).toBeNull();
        });

        it('show field changes, without the values of those not recorded', () => {
            toggle();
            const cells = Array.from(el.querySelectorAll('.audit-entry-changes tbody tr'))
                .map(tr => Array.from(tr.querySelectorAll('td')).map(td => td.textContent?.trim()));
            expect(cells).toEqual([['name', 'Ann', 'Anna'], ['password', '(changed, not recorded)']]);
        });

        it('show the other details, formatted, and the IP', () => {
            toggle();
            const details = Array.from(el.querySelectorAll('.audit-entry-detail'))
                .map(d => [d.querySelector('dt')?.textContent?.trim(), d.querySelector('dd')?.textContent?.trim()]);
            expect(details).toEqual([['deleteComments', 'true'], ['host', 'example.com']]);
            expect(el.querySelector('.audit-entry-ip')?.textContent?.trim()).toBe('10.0.0.0');
        });
    });
});
