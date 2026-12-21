import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { of } from 'rxjs';
import { DomainPropertiesComponent } from './domain-properties.component';
import { DomainInstallComponent } from './domain-install/domain-install.component';
import { ConfigService } from '../../../../_services/config.service';
import { mockProvider, provideMockConfigService, provideMockDomainSelectorService, provideMockPluginService } from '../../../../_testing/_mocks';
import { DomainMeta, DomainSelectorService } from '../../_services/domain-selector.service';
import { PluginService } from '../../../plugin/_services/plugin.service';
import { PluginPlugComponent } from '../../../plugin/plugin-plug/plugin-plug.component';
import { UIPlug } from '../../../plugin/_models/plugs';
import { Domain, DomainExtension, DomainUser, DomainUserRole, DynamicConfigItemDatatype } from '../../../../../generated-api';
import { provideLanguage } from '../../../../../environments/languages';
import { DomainConfigItemKey, DynamicConfig } from '../../../../_models/config';

describe('DomainPropertiesComponent', () => {

    let component: DomainPropertiesComponent;
    let fixture: ComponentFixture<DomainPropertiesComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DomainPropertiesComponent],
            providers: [
                provideMockConfigService(),
                provideMockDomainSelectorService(),
                provideMockPluginService(),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(DomainPropertiesComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });
});

describe('DomainPropertiesComponent with plugins', () => {

    /** Make a plug of the acme plugin in the given location. */
    const plug = (location: string, idx: number, props: Partial<UIPlug> = {}): UIPlug => ({
        pluginId:     'acme',
        pluginPath:   'acme',
        id:           `acme-${location.replaceAll('.', '-')}-${idx}`,
        location,
        componentTag: `acme-${idx}`,
        path:         '',
        ...props,
    });

    const headerPlugs = [plug('domain.details.header', 0), plug('domain.details.header', 1)];
    const pagePlugs   = [
        plug('domain.page', 0, {path: 'billing', label: 'Billing'}),
        // A page with no label has no button: whatever leads to it is up to the plugin
        plug('domain.page', 1, {path: 'hidden'}),
    ];

    const domain = {id: 'd1', host: 'example.com'} as Domain;

    /** The domain's configuration, as far as the page reads it. */
    const config = new DynamicConfig([{key: DomainConfigItemKey.enableRss, datatype: DynamicConfigItemDatatype.Bool, value: 'false'}]);

    /**
     * Render the page for domain d1, as a superuser or as a user of the given role in it. A superuser rather than an
     * owner stands for whoever can manage the domain, as an owner's page has an Installation section of its own.
     */
    const setup = async (role: DomainUserRole | 'superuser') => {
        const du = role === 'superuser' ? undefined : {domainId: 'd1', role} as DomainUser;
        await TestBed.configureTestingModule({
            imports: [DomainPropertiesComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                provideMockConfigService(),
                mockProvider(DomainSelectorService, {
                    domainLoading: signal(false),
                    domainMeta:    signal(new DomainMeta(domain, du, config, [], [], {}, role === 'superuser')),
                    domain:        signal(domain),
                }),
                mockProvider(PluginService, {
                    pluginConfig:       () => undefined,
                    pluginAvailable:    () => of(false),
                    uiPlugsForLocation: (location: string) =>
                        location === 'domain.details.header' ? headerPlugs :
                        location === 'domain.page'           ? pagePlugs :
                        undefined,
                }),
            ],
        })
            .compileComponents();

        const f = TestBed.createComponent(DomainPropertiesComponent);
        f.detectChanges();
        return f;
    };

    const pageLinks = (f: ComponentFixture<DomainPropertiesComponent>) =>
        (f.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('a[id^="domain-plug-link-"]');

    it('renders the header plugs as blocks of their own, with the domain as their context', async () => {
        const f = await setup(DomainUserRole.Commenter);
        const header = (f.nativeElement as HTMLElement).querySelector('#domain-plugin-header')!;
        const elements = header.querySelectorAll('app-plugin-plug');
        expect(elements.length).toBe(2);
        elements.forEach(el => expect(el.classList).toContain('d-block'));

        const plugs = f.debugElement.queryAll(By.directive(PluginPlugComponent))
            .map(de => de.componentInstance as PluginPlugComponent)
            .filter(c => c.plug()?.location === 'domain.details.header');
        expect(plugs.map(c => c.plug())).toEqual(headerPlugs);
        plugs.forEach(c => {
            expect(c.context()).toEqual({domainId: 'd1'});
            expect(c.layout()).toBe('compact');
        });
    });

    it('shows the host as the website name of a domain without one', async () => {
        const f = await setup(DomainUserRole.Commenter);
        const names = [...(f.nativeElement as HTMLElement).querySelectorAll('#domainDetailTable dt')]
            .filter(dt => dt.textContent?.trim() === 'Website name')
            .map(dt => dt.nextElementSibling?.textContent?.trim());
        expect(names).toEqual(['example.com']);
    });

    it('offers a button for each labelled domain page to a user who can manage the domain', async () => {
        const f = await setup('superuser');
        const links = pageLinks(f);
        expect(links.length).toBe(1);
        expect(links[0].id).toBe('domain-plug-link-acme-domain-page-0');
        expect(links[0].textContent?.trim()).toBe('Billing');
        expect(links[0].getAttribute('href')).toBe('/plugin/acme/billing');
    });

    it('offers no domain page to a user who can\'t manage the domain', async () => {
        const f = await setup(DomainUserRole.Moderator);
        expect(pageLinks(f).length).toBe(0);
    });
});

describe('DomainPropertiesComponent Perspective shutdown warning', () => {

    const domain      = {id: 'd1', host: 'example.com'} as Domain;
    const akismet     = {id: 'akismet',     name: 'Akismet'}     as DomainExtension;
    const perspective = {id: 'perspective', name: 'Perspective'} as DomainExtension;
    const config      = new DynamicConfig([{key: DomainConfigItemKey.enableRss, datatype: DynamicConfigItemDatatype.Bool, value: 'false'}]);

    it.each([
        {name: 'superuser, extension enabled',             role: undefined,                available: [akismet, perspective], enabled: [perspective],          want: true},
        {name: 'owner, extension enabled',                 role: DomainUserRole.Owner,     available: [akismet, perspective], enabled: [akismet, perspective], want: true},
        {name: 'owner, only another extension enabled',    role: DomainUserRole.Owner,     available: [akismet, perspective], enabled: [akismet],              want: false},
        {name: 'owner, extension unavailable on instance', role: DomainUserRole.Owner,     available: [akismet],              enabled: [perspective],          want: false},
        {name: 'moderator, extension enabled',             role: DomainUserRole.Moderator, available: [akismet, perspective], enabled: [perspective],          want: false},
    ])('is shown only when relevant: $name', async ({role, available, enabled, want}) => {
        const du = role && {domainId: 'd1', role} as DomainUser;
        await TestBed.configureTestingModule({
            imports: [DomainPropertiesComponent],
            providers: [
                provideRouter([]),
                provideLanguage(),
                provideMockConfigService(),
                mockProvider(DomainSelectorService, {
                    domainLoading: signal(false),
                    domainMeta:    signal(new DomainMeta(domain, du, config, [], enabled, {}, !role)),
                    domain:        signal(domain),
                }),
                provideMockPluginService(),
            ],
        })
            // Installation instructions, which an owner sees, aren't of interest here
            .overrideComponent(DomainPropertiesComponent, {remove: {imports: [DomainInstallComponent]}, add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]}})
            .compileComponents();

        // Make the extensions known to the instance
        const cfgSvc = TestBed.inject(ConfigService) as {rsExtensions: unknown};
        cfgSvc.rsExtensions = {hasValue: () => true, value: () => available, destroy: () => undefined};

        const f = TestBed.createComponent(DomainPropertiesComponent);
        f.detectChanges();
        expect(!!(f.nativeElement as HTMLElement).querySelector('#perspective-shutdown')).toBe(want);
    });
});
