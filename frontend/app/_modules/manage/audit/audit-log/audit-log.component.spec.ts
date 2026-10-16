import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import { ApiGeneralService } from '../../../../../generated-api';
import { ConfigService } from '../../../../_services/config.service';
import { PrincipalService } from '../../../../_services/principal.service';
import { ViewFilterSortService } from '../../../../_services/view-filter-sort.service';
import { mockProvider, provideMockNoticeService } from '../../../../_testing/_mocks';
import { provideLanguage } from '../../../../../environments/languages';
import { AuditLogComponent } from './audit-log.component';

describe('AuditLogComponent', () => {

    let fixture: ComponentFixture<AuditLogComponent>;
    let component: AuditLogComponent;
    let auditList: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        auditList = vi.fn(() => of({entries: []}));
        await TestBed.configureTestingModule({
            imports: [AuditLogComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                provideMockNoticeService(),
                mockProvider(ApiGeneralService, {auditList}),
                mockProvider(ConfigService, {pluginConfig: {plugins: [{id: 'acme', path: 'acme'}]}, canLoadMore: () => false}),
                mockProvider(PrincipalService, {principal: () => undefined}),
                // No debouncing, no storage
                mockProvider(ViewFilterSortService, {filterSignal: (_: string, model: any) => model}),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(AuditLogComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    /** Arguments of the last call to auditList(), made by fetching a page with the current source. */
    const lastCall = () => {
        component.source()('cursor');
        return auditList.mock.lastCall!;
    };

    /** Criteria offered in the "Filter" dropdown. */
    const criteria = () =>
        Array.from(fixture.nativeElement.querySelectorAll('.filter-criterion')).map(c => (c as HTMLElement).dataset['criterion']);

    /** Criteria shown as tags. */
    const tags = () =>
        Array.from(fixture.nativeElement.querySelectorAll('.filter-tag')).map(t => (t as HTMLElement).dataset['criterion']);

    it('offers the criteria', () => {
        expect(criteria()).toEqual(['pluginId', 'action', 'correlationId', 'objectType', 'outcome', 'method', 'from', 'to']);
        expect(tags()).toEqual([]);
    });

    it('offers the loaded plugins as sources', () => {
        expect(component.sourceOptions.map(o => o.value)).toEqual(['none', 'acme']);
    });

    it('shows the filter as tags, and removes them', () => {
        component.filterModel.update(f => ({...f, pluginId: 'acme', outcome: 'denied'}));
        fixture.detectChanges();
        expect(tags()).toEqual(['pluginId', 'outcome']);
        const text = (fixture.nativeElement.querySelector('#audit-filters') as HTMLElement).textContent;
        expect(text).toContain('acme');
        expect(text).toContain('Denied');
        expect(lastCall()[0]).toBe('acme');
        expect(lastCall()[6]).toBe('denied');

        // Remove one
        fixture.nativeElement.querySelector('.filter-tag[data-criterion="outcome"] button').click();
        fixture.detectChanges();
        expect(tags()).toEqual(['pluginId']);
        expect(lastCall()[6]).toBeUndefined();
    });

    it('fetches the first page unfiltered', () => {
        expect(auditList).toHaveBeenCalledWith(...Array(12).fill(undefined));
    });

    it('passes the filter on', () => {
        component.filterModel.set({
            pluginId:      'acme',
            action:        'user.',
            correlationId: '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b',
            objectType:    'domain',
            outcome:       'denied',
            method:        'sso',
            from:          '2026-10-01',
            to:            '2026-10-09',
        });
        expect(lastCall()).toEqual([
            'acme', 'user.', undefined, 'domain', undefined, undefined, 'denied', '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b', 'sso',
            new Date(2026, 9, 1).toISOString(),
            new Date(2026, 9, 10).toISOString(), // The end day is included
            'cursor',
        ]);
    });

    it('leaves out an invalid action', () => {
        component.filterModel.update(f => ({...f, action: 'user_ban'}));
        expect(lastCall()[1]).toBeUndefined();
    });

    it('leaves out an invalid correlation ID, and trims a valid one', () => {
        component.filterModel.update(f => ({...f, correlationId: 'not-a-uuid'}));
        expect(lastCall()[7]).toBeUndefined();
        component.filterModel.update(f => ({...f, correlationId: ' 0190A6F2-3C4D-7E8F-9A0B-1C2D3E4F5A6B\n'}));
        expect(lastCall()[7]).toBe('0190A6F2-3C4D-7E8F-9A0B-1C2D3E4F5A6B');
    });

    it('replaces the filter with a correlation ID from the query, which leaves the query', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        component.filterModel.update(f => ({...f, outcome: 'denied', action: 'user.'}));
        fixture.componentRef.setInput('correlationId', '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b');
        fixture.detectChanges();

        expect(component.filterModel()).toEqual({
            pluginId: '', action: '', correlationId: '0190a6f2-3c4d-7e8f-9a0b-1c2d3e4f5a6b', objectType: '', outcome: '', method: '', from: '', to: '',
        });
        expect(tags()).toEqual(['correlationId']);
        expect(navigate).toHaveBeenCalledWith([], {queryParams: {correlationId: null}, queryParamsHandling: 'merge', replaceUrl: true});
    });

    it('ignores an invalid correlation ID from the query', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        component.filterModel.update(f => ({...f, outcome: 'denied'}));
        fixture.componentRef.setInput('correlationId', 'bogus');
        fixture.detectChanges();
        expect(component.filterModel().outcome).toBe('denied');
        expect(navigate).not.toHaveBeenCalled();
    });

    it('narrows down to the actor, object, and domain from the query', () => {
        component.filterModel.update(f => ({...f, objectType: 'domain'}));
        fixture.componentRef.setInput('actorUserId', 'actor-id');
        fixture.componentRef.setInput('objectType',  'user');
        fixture.componentRef.setInput('objectId',    'object-id');
        fixture.componentRef.setInput('domainId',    'domain-id');
        fixture.detectChanges();

        // The object from the query takes the place of the filter's object type
        const args = lastCall();
        expect(args.slice(2, 6)).toEqual(['actor-id', 'user', 'object-id', 'domain-id']);
        expect(criteria()).not.toContain('objectType');
        expect(tags()).toEqual(['actorUserId', 'objectId', 'domainId']);
    });

    it('removes the narrowing down from the query', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        fixture.componentRef.setInput('actorUserId', 'actor-id');
        fixture.componentRef.setInput('objectType',  'user');
        fixture.componentRef.setInput('objectId',    'object-id');
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.filter-tag[data-criterion="objectId"] .filter-tag-value').textContent)
            .toBe('User object-id');

        const remove = (name: string) => fixture.nativeElement.querySelector(`.filter-tag[data-criterion="${name}"] button`).click();
        remove('actorUserId');
        expect(navigate).toHaveBeenLastCalledWith([], {queryParams: {actorUserId: null}, queryParamsHandling: 'merge'});
        remove('objectId');
        expect(navigate).toHaveBeenLastCalledWith([], {queryParams: {objectType: null, objectId: null}, queryParamsHandling: 'merge'});
    });

    it('clears the filter along with the narrowing down from the query', () => {
        const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        component.filterModel.update(f => ({...f, outcome: 'denied'}));
        fixture.componentRef.setInput('domainId', 'domain-id');
        fixture.detectChanges();
        expect(tags()).toEqual(['domainId', 'outcome']);

        fixture.nativeElement.querySelector('#filterClear').click();
        fixture.detectChanges();
        expect(component.filterModel().outcome).toBe('');
        expect(navigate).toHaveBeenCalledWith([], {
            queryParams:         {actorUserId: null, objectType: null, objectId: null, domainId: null},
            queryParamsHandling: 'merge',
        });
    });

    it('ignores an object type from the query without an object ID', () => {
        fixture.componentRef.setInput('objectType', 'user');
        fixture.detectChanges();
        expect(lastCall()[3]).toBeUndefined();
    });

    describe('dayStart()', () => {

        it('makes the start of a day, shifted', () => {
            expect(AuditLogComponent.dayStart('2026-10-10', 0)).toBe(new Date(2026, 9, 10).toISOString());
            expect(AuditLogComponent.dayStart('2026-12-31', 1)).toBe(new Date(2027, 0, 1).toISOString());
        });

        it('makes nothing of no or an invalid day', () => {
            expect(AuditLogComponent.dayStart('', 0))     .toBeUndefined();
            expect(AuditLogComponent.dayStart('bogus', 0)).toBeUndefined();
        });
    });
});
