import { TestBed } from '@angular/core/testing';
import { PluginService } from './plugin.service';
import { provideMockConfigService, provideMockPluginMessageService } from '../../../_testing/_mocks';
import { ConfigService } from '../../../_services/config.service';
import { PluginConfig } from '../../../../generated-api';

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
                {location: '',              componentTag: 'foo-public', path: 'public'},
                {location: 'controlCenter', componentTag: 'foo-cc',     path: 'cc'},
                // A plug with no path makes no page, wherever it is
                {location: 'controlCenter', componentTag: 'foo-none'},
            ]};
            const bar: Partial<PluginConfig> = {id: 'bar', path: 'bar', uiPlugs: [
                {location: 'controlCenter', componentTag: 'bar-cc', path: 'x/y'},
            ]};
            withPlugins(foo, bar);

            const routes = service.controlCenterRoutes();
            expect(routes.length).toBe(1);
            expect(routes[0].path).toBe('plugin');
            expect(routes[0].children!.map(r => r.path)).toEqual(['foo/cc', 'bar/x/y']);
            expect(routes[0].children![0].data).toEqual({plugin: foo, plug: foo.uiPlugs![1]});
        });
    });
});
