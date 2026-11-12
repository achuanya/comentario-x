import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal, WritableSignal } from '@angular/core';
import { StaticConfigComponent } from './static-config.component';
import { provideMockConfigService, provideMockVersionService } from '../../../../_testing/_mocks';
import { provideLanguage } from '../../../../../environments/languages';
import { InstanceVersions, ReleaseMetadata } from '../../../../../generated-api';

describe('StaticConfigComponent', () => {

    let component: StaticConfigComponent;
    let fixture: ComponentFixture<StaticConfigComponent>;
    let latestRelease: WritableSignal<ReleaseMetadata | undefined>;
    let isUpgradable: WritableSignal<boolean | undefined>;
    let versions: WritableSignal<InstanceVersions | undefined>;

    beforeEach(async () => {
        latestRelease = signal(undefined);
        isUpgradable  = signal(undefined);
        versions      = signal(undefined);
        await TestBed.configureTestingModule({
            imports: [StaticConfigComponent],
            providers: [
                provideMockConfigService(),
                provideMockVersionService({versions, latestRelease, isUpgradable}),
                provideLanguage(),
            ],
        })
            .compileComponents();
        fixture = TestBed.createComponent(StaticConfigComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    /** The value of the item with the given title, if any. */
    const dd = (title: string): HTMLElement | undefined =>
        Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('dt'))
            .find(e => e.textContent?.trim() === title)
            ?.nextElementSibling as HTMLElement | undefined;

    /** The Comentario version item's value. */
    const versionDd = (): HTMLElement => dd('Comentario version')!;

    it('is created', () => {
        expect(component).toBeTruthy();
    });

    it('tells nothing about upgrades while the version data is unknown', () => {
        const dd = versionDd();
        expect(dd.textContent).not.toContain('upgrade');
        expect(dd.querySelector('a')).toBeNull();
        expect(dd.classList).not.toContain('bg-warning-subtle');
    });

    it('tells no upgrade is available', () => {
        latestRelease.set({name: 'v1.0', version: 'v1.0', pageUrl: 'https://example.com/v1.0'});
        isUpgradable.set(false);
        fixture.detectChanges();
        const dd = versionDd();
        expect(dd.textContent).toContain('No upgrade available.');
        expect(dd.querySelector('a')).toBeNull();
        expect(dd.classList).not.toContain('bg-warning-subtle');
    });

    it('links to an available upgrade', () => {
        latestRelease.set({name: 'v2.89 BooBuster', version: 'v2.89', pageUrl: 'https://example.com/v2.89'});
        isUpgradable.set(true);
        fixture.detectChanges();
        const dd = versionDd();
        const a = dd.querySelector('a')!;
        expect(a.getAttribute('href')).toBe('https://example.com/v2.89');
        expect(a.textContent?.replace(/\s+/g, ' ').trim()).toBe('Upgrade available: v2.89 BooBuster');
        expect(dd.textContent).not.toContain('No upgrade available.');
        expect(dd.classList).toContain('bg-warning-subtle');
    });

    describe('versions', () => {

        it('shows nothing while unknown', () => {
            expect(versionDd().textContent?.trim()).toBe('');
            expect(dd('Database version')!.textContent?.trim()).toBe('');
            expect(dd('Plugins')).toBeUndefined();
        });

        it('shows server and database versions, and no plugins when none are loaded', () => {
            versions.set({current: '1.2.3', buildDate: '2026-01-01T00:00:00Z', dbVersion: 'DB 17', isUpgradable: false, plugins: []});
            fixture.detectChanges();
            expect(versionDd().textContent).toContain('1.2.3');
            expect(dd('Database version')!.textContent?.trim()).toBe('DB 17');
            expect(dd('Plugins')).toBeUndefined();
        });

        it('lists plugin versions', () => {
            versions.set({
                current:      '1.2.3',
                buildDate:    '2026-01-01T00:00:00Z',
                dbVersion:    'DB 17',
                isUpgradable: false,
                plugins:      [{id: 'acme', version: '0.4.2'}, {id: 'zeta', version: ''}],
            });
            fixture.detectChanges();
            const items = Array.from<HTMLElement>(dd('Plugins')!.querySelectorAll('li'))
                .map(li => li.textContent?.replace(/\s+/g, ' ').trim());
            expect(items).toEqual(['acme 0.4.2', 'zeta (version unknown)']);
        });
    });
});
