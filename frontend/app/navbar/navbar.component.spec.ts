import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NavbarComponent } from './navbar.component';
import { mockProvider, provideMockActivatedRoute, provideMockDocsService, provideMockPrincipalService } from '../_testing/_mocks';
import { PluginService } from '../_modules/plugin/_services/plugin.service';
import { UIPlug } from '../_modules/plugin/_models/plugs';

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

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [NavbarComponent],
            providers: [
                provideMockDocsService(),
                mockProvider(PluginService, {uiPlugsForLocation: (location: string) => location === 'navbar.menu' ? plugs : undefined}),
                provideMockPrincipalService(),
                provideMockActivatedRoute(),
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

    it('links each plug to its page, whatever the number of segments in its path', () => {
        const href = (idx: number) =>
            fixture.nativeElement.querySelector(`#navbar-plug-link-foo-navbar-menu-${idx}`)?.getAttribute('href');
        expect(href(0)).toBe('/plugin/foo/page');
        expect(href(1)).toBe('/plugin/foo/x/y');
    });
});
