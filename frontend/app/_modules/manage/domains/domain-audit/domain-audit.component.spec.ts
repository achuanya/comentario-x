import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ApiGeneralService, Domain } from '../../../../../generated-api';
import { DomainMeta, DomainSelectorService } from '../../_services/domain-selector.service';
import { mockProvider, provideMockConfigService, provideMockNoticeService, provideMockPrincipalService } from '../../../../_testing/_mocks';
import { provideLanguage } from '../../../../../environments/languages';
import { DomainAuditComponent } from './domain-audit.component';

describe('DomainAuditComponent', () => {

    let fixture: ComponentFixture<DomainAuditComponent>;
    let component: DomainAuditComponent;
    const domain = signal<Domain | undefined>(undefined);
    const domainAuditList = vi.fn(() => of({entries: []}));

    beforeEach(async () => {
        domain.set(undefined);
        domainAuditList.mockClear();
        await TestBed.configureTestingModule({
            imports: [DomainAuditComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                provideMockConfigService(),
                provideMockNoticeService(),
                provideMockPrincipalService(),
                mockProvider(ApiGeneralService, {domainAuditList}),
                mockProvider(DomainSelectorService, {domainLoading: signal(false), domainMeta: signal(new DomainMeta()), domain}),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainAuditComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('lists nothing without a domain', () => {
        expect(component.source()).toBeUndefined();
        expect(fixture.nativeElement.querySelector('app-audit-entry-list')).toBeNull();
    });

    it('lists the entries of the selected domain', () => {
        domain.set({id: 'domain-id', host: 'example.com'} as Domain);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('app-audit-entry-list')).toBeTruthy();
        expect(domainAuditList).toHaveBeenCalledWith('domain-id', undefined);
    });
});
