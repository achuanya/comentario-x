import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal, WritableSignal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { FooterComponent } from './footer.component';
import {
    mockProvider,
    provideMockConfigService,
    provideMockDocsService,
    provideMockPrincipalService,
    provideMockVersionService,
} from '../_testing/_mocks';
import { PluginService } from '../_modules/plugin/_services/plugin.service';
import { UILogo, UIPlug } from '../_modules/plugin/_models/plugs';

describe('FooterComponent', () => {

    let component: FooterComponent;
    let fixture: ComponentFixture<FooterComponent>;
    let current: WritableSignal<string | undefined>;

    /** Plugs in the footer menu: one at a single-segment path, one at a multi-segment one. */
    const plugs: UIPlug[] = ['page', 'x/y'].map((path, idx) => ({
        pluginId:     'foo',
        pluginPath:   'foo',
        id:           `foo-footer-menu-${idx}`,
        location:     'footer.menu',
        label:        `Item ${idx}`,
        componentTag: 'foo-page',
        path,
    }));

    /** Logo the plugin service serves. */
    const logo: UILogo = {url: 'https://comments.example.com/acme/logo.svg', iconUrl: 'https://comments.example.com/acme/icon.svg', alt: 'Acme'};

    beforeEach(async () => {
        current = signal(undefined);
        await TestBed.configureTestingModule({
            imports: [FooterComponent],
            providers: [
                provideMockDocsService(),
                mockProvider(PluginService, {uiPlugsForLocation: (location: string) => location === 'footer.menu' ? plugs : undefined, logo: () => logo}),
                provideMockPrincipalService(),
                provideMockConfigService(),
                provideMockVersionService({current}),
                provideRouter([]),
            ],
        })
            .compileComponents();

        fixture = TestBed.createComponent(FooterComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('shows the logo the plugin service serves', () => {
        const img = (selector: string): HTMLImageElement => fixture.nativeElement.querySelector(selector);
        expect(img('footer img').getAttribute('src')).toBe(logo.url);
        expect(img('footer img').alt).toBe('Acme');
        expect(img('footer img').classList).toContain('app-logo');
    });

    it('links each plug to its page, whatever the number of segments in its path', () => {
        const href = (idx: number) =>
            fixture.nativeElement.querySelector(`#footer-plug-link-foo-footer-menu-${idx}`)?.getAttribute('href');
        expect(href(0)).toBe('/plugin/foo/page');
        expect(href(1)).toBe('/plugin/foo/x/y');
    });

    describe('version', () => {

        const versionEl = (): HTMLElement | null => fixture.nativeElement.querySelector('.footer-version');

        it('is hidden while unknown, i.e. not disclosed to the user', () => {
            expect(versionEl()).toBeNull();
        });

        it('is shown when known', () => {
            current.set('1.2.3');
            fixture.detectChanges();
            expect(versionEl()!.textContent?.trim()).toBe('Version 1.2.3');
        });
    });
});
