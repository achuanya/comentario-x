import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ControlCenterComponent } from './control-center.component';
import { mockProvider, provideMockApiGeneralService, provideMockAuthService, provideMockCommentService, provideMockConfigService, provideMockConfiguration, provideMockDomainSelectorService } from '../../../_testing/_mocks';
import { PluginService } from '../../plugin/_services/plugin.service';
import { UILogo, UIPlug } from '../../plugin/_models/plugs';

describe('ControlCenterComponent', () => {

    let component: ControlCenterComponent;
    let fixture: ComponentFixture<ControlCenterComponent>;

    /** Make a sidebar plug in the given location. */
    const plug = (location: string, idx: number, extra?: Partial<UIPlug>): UIPlug => ({
        pluginId:     'foo',
        pluginPath:   'foo',
        id:           `foo-${location.replace('.', '-')}-${idx}`,
        location,
        label:        `Item ${location} ${idx}`,
        componentTag: 'foo-page',
        path:         `page${idx}`,
        ...extra,
    });

    /** Sidebar plugs by location. */
    const plugs: Record<string, UIPlug[]> = {
        'sidebar.main':    [plug('sidebar.main', 0)],
        'sidebar.account': [
            plug('sidebar.account', 0, {icon: {prefix: 'fas', iconName: 'foo' as any, icon: [10, 20, [], '', 'M0 0H10V20Z']}}),
            plug('sidebar.account', 1, {path: 'x/y'}),
        ],
    };

    /** Logo the plugin service serves. */
    const logo: UILogo = {url: 'https://comments.example.com/acme/logo.svg', iconUrl: 'https://comments.example.com/acme/icon.svg', alt: 'Acme'};

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [ControlCenterComponent],
            providers: [
                provideRouter([]),
                provideMockConfiguration(),
                provideMockConfigService(),
                provideMockApiGeneralService(),
                provideMockDomainSelectorService(),
                provideMockAuthService(),
                provideMockCommentService(),
                mockProvider(PluginService, {uiPlugsForLocation: (location: string) => plugs[location], logo: () => logo}),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(ControlCenterComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('shows the logo the plugin service serves', () => {
        const img = (selector: string): HTMLImageElement => fixture.nativeElement.querySelector(selector);
        expect(img('.cc-logo-expanded').getAttribute('src')).toBe(logo.url);
        expect(img('.cc-logo-expanded').alt).toBe('Acme');
        expect(img('.cc-logo-expanded').classList).toContain('app-logo');
        expect(img('.cc-logo-collapsed').getAttribute('src')).toBe(logo.iconUrl);
        expect(img('.cc-logo-collapsed').alt).toBe('Acme');
        expect(img('.cc-logo-collapsed').classList).toContain('app-logo');
    });

    describe('sidebar plugs', () => {

        const link = (id: string) => fixture.nativeElement.querySelector(`#sidebar-plug-link-${id}`) as HTMLAnchorElement | null;

        it('lists a plug of each section as a link to its Control Center page', () => {
            expect(link('foo-sidebar-main-0')?.getAttribute('href')).toBe('/manage/plugin/foo/page0');
            expect(link('foo-sidebar-main-0')?.textContent?.trim()).toBe('Item sidebar.main 0');
            expect(link('foo-sidebar-account-1')?.getAttribute('href')).toBe('/manage/plugin/foo/x/y');
        });

        it('lists plugs in their order, after the section\'s own items', () => {
            const ids = Array.from(fixture.nativeElement.querySelectorAll('#sidebarProfile, [id^="sidebar-plug-link-foo-sidebar-account"]'))
                .map(el => (el as HTMLElement).id);
            expect(ids).toEqual(['sidebarProfile', 'sidebar-plug-link-foo-sidebar-account-0', 'sidebar-plug-link-foo-sidebar-account-1']);
        });

        it('draws the plug\'s icon, or the generic plugin icon if it has none', () => {
            const viewBox = (id: string) => link(id)?.querySelector('fa-icon svg')?.getAttribute('viewBox');
            expect(viewBox('foo-sidebar-account-0')).toBe('0 0 10 20');
            expect(link('foo-sidebar-account-1')?.querySelector('fa-icon svg')?.getAttribute('data-icon')).toBe('puzzle-piece');
        });

        it('lists no admin plugs to a non-superuser', () => {
            expect(fixture.nativeElement.querySelector('[id^="sidebar-plug-link-foo-sidebar-admin"]')).toBeNull();
        });
    });
});
