import { WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NavbarComponent } from './navbar.component';
import { mockProvider, provideMockConfigService, provideMockConfiguration, provideMockDocsService, provideMockNoticeService, provideMockPrincipalService } from '../_testing/_mocks';
import { PrincipalService } from '../_services/principal.service';
import { NoticeService } from '../_services/notice.service';
import { Notice, NoticeSeverity } from '../_models/notice';
import { Principal } from '../../generated-api';
import { PluginService } from '../_modules/plugin/_services/plugin.service';
import { UILogo, UIPlug } from '../_modules/plugin/_models/plugs';

describe('NavbarComponent', () => {
    let component: NavbarComponent;
    let fixture: ComponentFixture<NavbarComponent>;

    /** Plugs in the navbar menu: one at a single-segment path, one at a multi-segment one. */
    const plugs: UIPlug[] = ['page', 'x/y'].map((path, idx) => ({
        pluginId:     'foo',
        pluginPath:   'foo',
        id:           `foo-navbar-menu-${idx}`,
        location:     'navbar.menu',
        label:        `Item ${idx}`,
        componentTag: 'foo-page',
        path,
    }));

    /** Logo the plugin service serves. */
    const logo: UILogo = {url: 'https://comments.example.com/acme/logo.svg', iconUrl: 'https://comments.example.com/acme/icon.svg', alt: 'Acme'};

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [NavbarComponent],
            providers: [
                provideMockDocsService(),
                mockProvider(PluginService, {uiPlugsForLocation: (location: string) => location === 'navbar.menu' ? plugs : undefined, logo: () => logo}),
                provideMockPrincipalService(),
                provideMockNoticeService(),
                provideMockConfiguration(),
                provideMockConfigService(),
                provideRouter([]),
            ],
        })
            .compileComponents();
    });

    beforeEach(() => {
        fixture = TestBed.createComponent(NavbarComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('shows the logo the plugin service serves', () => {
        const img = (selector: string): HTMLImageElement => fixture.nativeElement.querySelector(selector);
        expect(img('#navbar-logo img').getAttribute('src')).toBe(logo.url);
        expect(img('#navbar-logo img').alt).toBe('Acme');
        expect(img('#navbar-logo img').classList).toContain('app-logo');
    });

    it('links each plug to its page, whatever the number of segments in its path', () => {
        const href = (idx: number) =>
            fixture.nativeElement.querySelector(`#navbar-plug-link-foo-navbar-menu-${idx}`)?.getAttribute('href');
        expect(href(0)).toBe('/plugin/foo/page');
        expect(href(1)).toBe('/plugin/foo/x/y');
    });

    describe('notice badge', () => {

        const button = (): HTMLElement => fixture.nativeElement.querySelector('#user-nav-button');
        const badge = (): HTMLElement | null => fixture.nativeElement.querySelector('#user-nav-button #user-nav-notice-badge');

        const notice = (key: string, severity: NoticeSeverity): Notice =>
            ({key, severity, placement: 'global', lifetime: 'sticky', dismissal: 'once', seq: 1, message: key});

        const setGlobal = (nn: Notice[]) => {
            (TestBed.inject(NoticeService).global as WritableSignal<Notice[]>).set(nn);
            fixture.detectChanges();
        };

        beforeEach(() => {
            (TestBed.inject(PrincipalService).principal as WritableSignal<Principal | undefined>).set({id: 'u1', name: 'Jane'} as Principal);
            fixture.detectChanges();
        });

        it('is absent without notices', () => {
            expect(button()).not.toBeNull();
            expect(badge()).toBeNull();
            expect(button().hasAttribute('title')).toBe(false);
        });

        it('shows the number of notices, coloured after the most important one', () => {
            setGlobal([notice('a', 'error'), notice('b', 'info')]);
            expect(badge()!.textContent).toBe('2');
            expect(button().title).toBe('2 notices');
            expect(badge()!.classList).toContain('text-bg-danger');
        });

        it('reads a single notice in the singular', () => {
            setGlobal([notice('a', 'warning')]);
            expect(badge()!.textContent).toBe('1');
            expect(button().title).toBe('1 notice');
            expect(badge()!.classList).toContain('text-bg-warning');
        });

        it('leaves hints out', () => {
            setGlobal([notice('a', 'hint')]);
            expect(badge()).toBeNull();
            expect(button().hasAttribute('title')).toBe(false);

            setGlobal([notice('a', 'info'), notice('b', 'hint')]);
            expect(badge()!.textContent).toBe('1');
            expect(button().title).toBe('1 notice');
            expect(badge()!.classList).toContain('text-bg-info');
        });

        it('goes away once the notices are gone', () => {
            setGlobal([notice('a', 'info')]);
            expect(badge()).not.toBeNull();
            setGlobal([]);
            expect(badge()).toBeNull();
            expect(button().hasAttribute('title')).toBe(false);
        });
    });
});
