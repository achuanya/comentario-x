import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { of } from 'rxjs';
import { UserPropertiesComponent } from './user-properties.component';
import { mockProvider, provideMockConfigService, provideMockNoticeService, provideMockPrincipalService } from '../../../../_testing/_mocks';
import { ApiGeneralService } from '../../../../../generated-api';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';
import { UIPlug } from '../../../plugin/_models/plugs';
import { provideLanguage } from '../../../../../environments/languages';

describe('UserPropertiesComponent', () => {

    let component: UserPropertiesComponent;
    let fixture: ComponentFixture<UserPropertiesComponent>;

    /** A plug in the user.details location. */
    const detailsPlug: UIPlug = {
        pluginId:     'acme',
        pluginPath:   'acme',
        id:           'acme-user-details-0',
        location:     'user.details',
        componentTag: 'acme-user-panel',
        path:         '',
    };

    /** Plugs in the user.page location: one with a label, which gets a button, and one without. */
    const pagePlugs: UIPlug[] = [
        {pluginId: 'acme', pluginPath: 'acme', id: 'acme-user-page-0', location: 'user.page', componentTag: 'acme-billing', path: 'billing', label: 'Billing'},
        {pluginId: 'acme', pluginPath: 'acme', id: 'acme-user-page-1', location: 'user.page', componentTag: 'acme-hidden',  path: 'hidden'},
    ];

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [UserPropertiesComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                mockProvider(ApiGeneralService, {
                    userGet:         () => of({user: {id: 'u1', email: 'u1@example.com'}, attributes: {}, domainUsers: [], domains: []}),
                    userSessionList: () => of([]),
                    auditList:       () => of({entries: []}),
                }),
                provideMockNoticeService(),
                provideMockPrincipalService(),
                provideMockConfigService(),
                mockProvider(PluginService, {
                    pluginConfig:       () => undefined,
                    pluginAvailable:    () => of(false),
                    uiPlugsForLocation: (location: string) =>
                        location === 'user.details' ? [detailsPlug] :
                        location === 'user.page'    ? pagePlugs :
                        undefined,
                }),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(UserPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('renders a user.details plug with the user as its context', async () => {
        fixture.componentRef.setInput('id', 'u1');
        await fixture.whenStable();
        fixture.detectChanges();

        const plugs = fixture.debugElement.queryAll(By.directive(PluginPlugComponent))
            .map(de => de.componentInstance as PluginPlugComponent);
        expect(plugs.length).toBe(1);
        expect(plugs[0].plug()).toBe(detailsPlug);
        expect(plugs[0].context()).toEqual({userId: 'u1'});
    });

    it('offers a button for each labelled user page', async () => {
        fixture.componentRef.setInput('id', 'u1');
        await fixture.whenStable();
        fixture.detectChanges();

        const links = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a[id^="user-plug-link-"]');
        expect(links.length).toBe(1);
        expect(links[0].id).toBe('user-plug-link-acme-user-page-0');
        expect(links[0].textContent?.trim()).toBe('Billing');
        expect(links[0].getAttribute('href')).toBe('/plugin/acme/billing');
    });
});
