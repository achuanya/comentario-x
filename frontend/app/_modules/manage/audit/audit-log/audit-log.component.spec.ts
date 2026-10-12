import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { submit } from '@angular/forms/signals';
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

    /** Values of the options of the given select. */
    const options = (selector: string) =>
        Array.from(fixture.nativeElement.querySelectorAll(`${selector} option`)).map(o => (o as HTMLOptionElement).value);

    /** Criteria shown as tags. */
    const tags = () =>
        Array.from(fixture.nativeElement.querySelectorAll('.audit-filter')).map(t => (t as HTMLElement).dataset['criterion']);

    it('offers the loaded plugins as sources', () => {
        expect(component.newCriterionModel().criterion).toBe('source');
        expect(options('#filterValue')).toEqual(['', 'host', 'plugin:acme']);
    });

    it('adds criteria one at a time, and removes them', async () => {
        component.newCriterionModel.set({criterion: 'outcome', value: 'denied'});
        await submit(component.newCriterionForm);
        component.newCriterionModel.set({criterion: 'source', value: 'plugin:acme'});
        await submit(component.newCriterionForm);
        fixture.detectChanges();

        // The value is started over, the criterion stays
        expect(component.newCriterionModel()).toEqual({criterion: 'source', value: ''});
        expect(tags()).toEqual(['source', 'outcome']);
        expect(component.valueName('source')).toBe('acme');
        expect(component.valueName('outcome')).toBe('Denied');
        expect(lastCall()[0]).toBe('plugin:acme');
        expect(lastCall()[6]).toBe('denied');

        // Adding a criterion again replaces its value
        component.newCriterionModel.set({criterion: 'source', value: 'host'});
        await submit(component.newCriterionForm);
        expect(component.filterModel().source).toBe('host');

        // Remove one
        fixture.nativeElement.querySelector('.audit-filter[data-criterion="outcome"] button').click();
        fixture.detectChanges();
        expect(tags()).toEqual(['source']);
        expect(lastCall()[6]).toBeUndefined();
    });

    it('adds no empty value nor an invalid action', async () => {
        await submit(component.newCriterionForm);
        component.newCriterionModel.set({criterion: 'action', value: 'user_ban'});
        expect(component.newCriterionForm.value().invalid()).toBe(true);
        await submit(component.newCriterionForm);
        expect(component.filterModel().action).toBe('');

        component.newCriterionModel.set({criterion: 'action', value: 'user.'});
        expect(component.newCriterionForm.value().invalid()).toBe(false);
    });

    it('fetches the first page unfiltered', () => {
        expect(auditList).toHaveBeenCalledWith(...Array(11).fill(undefined));
    });

    it('passes the filter on', () => {
        component.filterModel.set({source: 'plugin:acme', action: 'user.', objectType: 'domain', outcome: 'denied', method: 'sso', from: '2026-10-01', to: '2026-10-09'});
        expect(lastCall()).toEqual([
            'plugin:acme', 'user.', undefined, 'domain', undefined, undefined, 'denied', 'sso',
            new Date(2026, 9, 1).toISOString(),
            new Date(2026, 9, 10).toISOString(), // The end day is included
            'cursor',
        ]);
    });

    it('leaves out an invalid action', () => {
        component.filterModel.update(f => ({...f, action: 'user_ban'}));
        expect(lastCall()[1]).toBeUndefined();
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
        expect(options('#filterCriterion')).not.toContain('objectType');
        expect(tags()).toEqual(['actorUserId', 'objectId', 'domainId']);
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
