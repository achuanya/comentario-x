import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { DomainOperationsComponent } from './domain-operations.component';
import { provideMockActivatedRoute, provideMockApiGeneralService, provideMockDomainEventService, provideMockDomainSelectorService, provideMockNoticeService } from '../../../../_testing/_mocks';
import { ApiGeneralService, Domain } from '../../../../../generated-api';
import { DomainSelectorService } from '../../_services/domain-selector.service';
import { DomainEventService } from '../../_services/domain-event.service';
import { DONE_DURATION_MS } from '../../../../_utils/processing-status';

describe('DomainOperationsComponent', () => {

    let component: DomainOperationsComponent;
    let fixture: ComponentFixture<DomainOperationsComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainOperationsComponent],
            providers: [
                provideMockApiGeneralService(),
                provideMockNoticeService(),
                provideMockDomainEventService(),
                provideMockDomainSelectorService(),
                provideMockActivatedRoute(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainOperationsComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    describe('delete()', () => {

        const domain: Domain = {id: 'd1', host: 'example.com'} as Domain;
        let navigate: ReturnType<typeof vi.spyOn>;
        let events: Domain[];
        let selectorSvc: DomainSelectorService;

        beforeEach(() => {
            vi.useFakeTimers();
            selectorSvc = TestBed.inject(DomainSelectorService);
            (selectorSvc.domain as WritableSignal<Domain | undefined>).set(domain);
            vi.mocked(TestBed.inject(ApiGeneralService)).domainDelete = vi.fn(() => of(undefined)) as any;
            navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            events = [];
            TestBed.inject(DomainEventService).events.subscribe(e => events.push(e.domain));
        });

        afterEach(() => vi.useRealTimers());

        it('reports the deletion right away, and navigates to the domain list after the tick', async () => {
            const p = component.delete();
            await vi.advanceTimersByTimeAsync(0);
            expect(events).toEqual([domain]);
            expect(navigate).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
            await p;
            expect(selectorSvc.selectDomainId).toHaveBeenCalledExactlyOnceWith(undefined);
            expect(navigate).toHaveBeenCalledOnce();
        });

        it('doesn\'t navigate when the user leaves during the tick', async () => {
            const p = component.delete();
            await vi.advanceTimersByTimeAsync(0);
            fixture.destroy();
            await p;
            expect(events).toEqual([domain]);
            expect(selectorSvc.selectDomainId).not.toHaveBeenCalled();
            expect(navigate).not.toHaveBeenCalled();
        });
    });
});
