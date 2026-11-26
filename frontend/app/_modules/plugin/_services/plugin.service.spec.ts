import { TestBed } from '@angular/core/testing';
import { PluginService } from './plugin.service';
import { provideMockConfigService, provideMockPluginMessageService } from '../../../_testing/_mocks';
import { ConfigService } from '../../../_services/config.service';
import { InstancePluginConfig, PluginConfig } from '../../../../generated-api';

describe('PluginService', () => {

    let service: PluginService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [
                provideMockConfigService(),
                provideMockPluginMessageService(),
            ],
        });
        service = TestBed.inject(PluginService);
    });

    /** Make the config service serve the given plugins. */
    const withPlugins = (...plugins: Partial<PluginConfig>[]) =>
        (TestBed.inject(ConfigService) as any).pluginConfig = {plugins};

    it('is created', () => {
        expect(service).toBeTruthy();
    });

    describe('logo()', () => {

        /** Make the config service serve the given logo, at the given base URL. */
        const withLogo = (logo: InstancePluginConfig['logo'], baseUrl = 'https://comments.example.com/') => {
            const cfg = TestBed.inject(ConfigService) as any;
            cfg.pluginConfig = {plugins: [], logo};
            cfg.staticConfig = {...cfg.staticConfig, baseUrl};
        };

        it('returns the host\'s own logo when no plugin replaces it', () => {
            withLogo(undefined);
            expect(service.logo()).toEqual({url: 'images/logo.svg', iconUrl: 'images/icon.svg', alt: 'Comentario'});
        });

        it('resolves the URLs against the base URL', () => {
            withLogo({url: 'acme/logo.svg', iconUrl: 'acme/icon.svg', alt: 'Acme'});
            expect(service.logo()).toEqual({
                url:     'https://comments.example.com/acme/logo.svg',
                iconUrl: 'https://comments.example.com/acme/icon.svg',
                alt:     'Acme',
            });
        });

        it('keeps the host icon and alt text when the plugin supplies none', () => {
            withLogo({url: 'acme/logo.svg'}, 'https://comments.example.com');
            expect(service.logo()).toEqual({url: 'https://comments.example.com/acme/logo.svg', iconUrl: 'images/icon.svg', alt: 'Comentario'});
        });
    });

    describe('controlCenterRoutes()', () => {

        it('returns nothing without plugins', () => {
            withPlugins();
            expect(service.controlCenterRoutes()).toEqual([]);
        });

        it('returns nothing when no plugin has a Control Center page', () => {
            withPlugins({id: 'foo', path: 'foo', uiPlugs: [
                {location: '', componentTag: 'foo-page', path: 'page'},
                {location: 'profile', componentTag: 'foo-section'},
            ]});
            expect(service.controlCenterRoutes()).toEqual([]);
        });

        it('routes Control Center pages under "plugin", by plugin path', () => {
            const foo: Partial<PluginConfig> = {id: 'foo', path: 'foo', uiPlugs: [
                {location: '',             componentTag: 'foo-public', path: 'public'},
                {location: 'sidebar.main', componentTag: 'foo-cc',     path: 'cc'},
                // A plug with no path makes no page, wherever it is
                {location: 'sidebar.main', componentTag: 'foo-none'},
                // Nor is a domain page one of the Control Center's own
                {location: 'domain.page',  componentTag: 'foo-domain', path: 'domain'},
            ]};
            const bar: Partial<PluginConfig> = {id: 'bar', path: 'bar', uiPlugs: [
                {location: 'sidebar.main', componentTag: 'bar-cc', path: 'x/y'},
            ]};
            withPlugins(foo, bar);

            const routes = service.controlCenterRoutes();
            expect(routes.length).toBe(1);
            expect(routes[0].path).toBe('plugin');
            expect(routes[0].children!.map(r => r.path)).toEqual(['foo/cc', 'bar/x/y']);
            expect(routes[0].children![0].data).toEqual({plugin: foo, plug: foo.uiPlugs![1]});
        });

        it('routes sidebar pages as Control Center pages', () => {
            withPlugins({id: 'foo', path: 'foo', uiPlugs: [
                {location: 'sidebar.main',    componentTag: 'foo-main',    path: 'main'},
                {location: 'sidebar.admin',   componentTag: 'foo-admin',   path: 'admin'},
                {location: 'sidebar.account', componentTag: 'foo-account', path: 'account'},
            ]});
            expect(service.controlCenterRoutes()[0].children!.map(r => r.path)).toEqual(['foo/main', 'foo/admin', 'foo/account']);
        });
    });

    describe('domainPageRoutes()', () => {

        it('returns nothing when no plugin has a domain page', () => {
            withPlugins({id: 'foo', path: 'foo', uiPlugs: [
                {location: 'sidebar.main',          componentTag: 'foo-main',   path: 'main'},
                {location: 'domain.details.header', componentTag: 'foo-header'},
            ]});
            expect(service.domainPageRoutes()).toEqual([]);
        });

        it('routes domain pages under "plugin", by plugin path', () => {
            const foo: Partial<PluginConfig> = {id: 'foo', path: 'foo', uiPlugs: [
                {location: 'domain.page',  componentTag: 'foo-sub',  path: 'sub'},
                {location: 'sidebar.main', componentTag: 'foo-main', path: 'main'},
                // A plug with no path makes no page
                {location: 'domain.page',  componentTag: 'foo-none'},
            ]};
            const bar: Partial<PluginConfig> = {id: 'bar', path: 'bar', uiPlugs: [
                {location: 'domain.page', componentTag: 'bar-x', path: 'x/y'},
            ]};
            withPlugins(foo, bar);

            const routes = service.domainPageRoutes();
            expect(routes.length).toBe(1);
            expect(routes[0].path).toBe('plugin');
            expect(routes[0].children!.map(r => r.path)).toEqual(['foo/sub', 'bar/x/y']);
            expect(routes[0].children![0].data).toEqual({plugin: foo, plug: foo.uiPlugs![0]});
        });
    });

    describe('userPageRoutes()', () => {

        it('returns nothing when no plugin has a user page', () => {
            withPlugins({id: 'foo', path: 'foo', uiPlugs: [
                {location: 'domain.page',  componentTag: 'foo-domain', path: 'domain'},
                {location: 'user.details', componentTag: 'foo-details'},
            ]});
            expect(service.userPageRoutes()).toEqual([]);
        });

        it('routes user pages under "plugin", by plugin path, and nowhere else', () => {
            const foo: Partial<PluginConfig> = {id: 'foo', path: 'foo', uiPlugs: [
                {location: 'user.page',   componentTag: 'foo-sub',    path: 'sub'},
                {location: 'domain.page', componentTag: 'foo-domain', path: 'domain'},
                // A plug with no path makes no page
                {location: 'user.page',   componentTag: 'foo-none'},
            ]};
            withPlugins(foo);

            const routes = service.userPageRoutes();
            expect(routes.length).toBe(1);
            expect(routes[0].path).toBe('plugin');
            expect(routes[0].children!.map(r => r.path)).toEqual(['foo/sub']);
            expect(routes[0].children![0].data).toEqual({plugin: foo, plug: foo.uiPlugs![0]});

            // A user page is neither a domain's nor the Control Center's own
            expect(service.domainPageRoutes()[0].children!.map(r => r.path)).toEqual(['foo/domain']);
            expect(service.controlCenterRoutes()).toEqual([]);
        });
    });

    describe('uiPlugsForLocation()', () => {

        it('keeps the plugs of the location, in plugin and declaration order', () => {
            withPlugins(
                {id: 'foo', path: 'foo-path', uiPlugs: [
                    {location: 'sidebar.account', componentTag: 'foo-a', path: 'a', label: 'A'},
                    {location: 'sidebar.main',    componentTag: 'foo-m', path: 'm'},
                    {location: 'sidebar.account', componentTag: 'foo-b', path: 'b'},
                ]},
                {id: 'bar', path: 'bar-path', uiPlugs: [
                    {location: 'sidebar.account', componentTag: 'bar-c'},
                ]});
            expect(service.uiPlugsForLocation('sidebar.account')).toEqual([
                {pluginId: 'foo', pluginPath: 'foo-path', id: 'foo-sidebar-account-0', location: 'sidebar.account', label: 'A',       icon: undefined, componentTag: 'foo-a', path: 'a'},
                {pluginId: 'foo', pluginPath: 'foo-path', id: 'foo-sidebar-account-1', location: 'sidebar.account', label: undefined, icon: undefined, componentTag: 'foo-b', path: 'b'},
                {pluginId: 'bar', pluginPath: 'bar-path', id: 'bar-sidebar-account-0', location: 'sidebar.account', label: undefined, icon: undefined, componentTag: 'bar-c', path: ''},
            ]);
        });

        it('turns the plug\'s icon into an icon definition', () => {
            withPlugins({id: 'foo', path: 'foo', uiPlugs: [
                {location: 'sidebar.main', componentTag: 'foo-m', path: 'm', icon: {width: 448, height: 512, path: 'M0 0Z'}},
            ]});
            expect(service.uiPlugsForLocation('sidebar.main')![0].icon)
                .toEqual({prefix: 'fas', iconName: 'foo-sidebar-main-0', icon: [448, 512, [], '', 'M0 0Z']});
        });
    });
});
