import { TestBed } from '@angular/core/testing';
import { signal, WritableSignal } from '@angular/core';
import { of } from 'rxjs';
import { afterEach, Mock, vi } from 'vitest';
import { VersionService } from './version.service';
import { ApiGeneralService, InstanceVersions, ReleaseMetadata } from '../../../../generated-api';
import { PrincipalService } from '../../../_services/principal.service';
import { NoticeService } from '../../../_services/notice.service';
import { NoticeInit } from '../../../_models/notice';
import { Paths } from '../../../_utils/consts';
import { mockProvider } from '../../../_testing/_mocks';

describe('VersionService', () => {

    const KEY = 'server-upgrade-available';
    const HOUR = 3600 * 1000;

    const release: ReleaseMetadata = {name: 'v2.89 BooBuster', version: 'v2.89', pageUrl: 'https://example.com/v2.89'};

    /** Version data not related to upgrades. */
    const base = {buildDate: '2026-01-01T00:00:00Z', dbVersion: 'DB 1', plugins: []};

    let service: VersionService;
    let principal: WritableSignal<{id: string, isSuperuser?: boolean, countDomainsOwned?: number} | undefined>;
    let versions: InstanceVersions;
    let configVersionsGet: Mock;
    let info: Mock;
    let retract: Mock;

    const setup = (
        isSuperuser?: boolean,
        v: InstanceVersions = {...base, current: '1.2.3', latestRelease: release, isUpgradable: true},
        countDomainsOwned = 0,
    ) => {
        vi.useFakeTimers();
        principal = signal(isSuperuser === undefined ? undefined : {id: 'u1', isSuperuser, countDomainsOwned});
        versions = v;
        configVersionsGet = vi.fn(() => of(versions));
        info = vi.fn();
        retract = vi.fn();
        TestBed.configureTestingModule({
            providers: [
                mockProvider(ApiGeneralService, {configVersionsGet}),
                mockProvider(PrincipalService, {principal}),
                mockProvider(NoticeService, {info, retract}),
            ],
        });
        service = TestBed.inject(VersionService);
        flush();
    };

    /** Let the resource load and the effects run. */
    const flush = () => {
        TestBed.tick();
        TestBed.tick();
    };

    /** The notice most recently raised. */
    const lastNotice = (): NoticeInit => info.mock.lastCall![0];

    afterEach(() => vi.useRealTimers());

    describe('without a superuser', () => {

        it('fetches nothing without a user', () => {
            setup();
            expect(configVersionsGet).not.toHaveBeenCalled();
            expect(service.isUpgradable()).toBeUndefined();
            expect(service.latestRelease()).toBeUndefined();
            expect(service.current()).toBeUndefined();
            expect(info).not.toHaveBeenCalled();
        });

        it('fetches nothing for a regular user, not even later on', () => {
            setup(false);
            vi.advanceTimersByTime(2 * HOUR);
            flush();
            expect(configVersionsGet).not.toHaveBeenCalled();
            expect(info).not.toHaveBeenCalled();
            expect(vi.getTimerCount()).toBe(0);
        });
    });

    describe('with a domain owner', () => {

        /** What the server discloses to a domain owner. */
        const ownerVersions: InstanceVersions = {current: '1.2.3', buildDate: '2026-01-01T00:00:00Z'};

        it('fetches and exposes the server version once', () => {
            setup(false, ownerVersions, 2);
            vi.advanceTimersByTime(2 * HOUR);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(1);
            expect(service.current()).toBe('1.2.3');
            expect(service.versions()).toEqual(ownerVersions);
            expect(vi.getTimerCount()).toBe(0);
        });

        it('announces no upgrade', () => {
            setup(false, ownerVersions, 1);
            expect(service.isUpgradable()).toBeUndefined();
            expect(service.latestRelease()).toBeUndefined();
            expect(info).not.toHaveBeenCalled();
        });

        it('fetches nothing once the user owns no domains anymore', () => {
            setup(false, ownerVersions, 1);
            principal.set({id: 'u1', isSuperuser: false, countDomainsOwned: 0});
            flush();
            expect(service.versions()).toBeUndefined();
        });
    });

    describe('with a superuser', () => {

        it('exposes the version data', () => {
            setup(true);
            expect(configVersionsGet).toHaveBeenCalledTimes(1);
            expect(service.current()).toBe('1.2.3');
            expect(service.latestRelease()).toEqual(release);
            expect(service.isUpgradable()).toBe(true);
        });

        it('announces an available upgrade', () => {
            setup(true);
            expect(info).toHaveBeenCalledTimes(1);
            expect(lastNotice()).toEqual(expect.objectContaining({
                key:       KEY,
                revision:  'v2.89',
                placement: 'global',
                lifetime:  'sticky',
                dismissal: 'persist',
                title:     'Upgrade available',
            }));
            expect(lastNotice().messageHtml).toBe('A new Comentario release <strong>v2.89 BooBuster</strong> is available (you have 1.2.3).');
        });

        it('escapes the versions in the message', () => {
            // noinspection HtmlRequiredAltAttribute,HtmlDeprecatedAttribute
            setup(true, {...base, current: '1.2.3 <i>dev</i>', latestRelease: {...release, name: '<img src=x onerror="alert(1)"> & Co'}, isUpgradable: true});
            expect(lastNotice().messageHtml).toBe(
                'A new Comentario release <strong>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Co</strong> is available ' +
                '(you have 1.2.3 &lt;i&gt;dev&lt;/i&gt;).');
        });

        it('offers release details and the instance configuration', () => {
            setup(true);
            const open = vi.spyOn(window, 'open').mockReturnValue(null);
            const [details, config] = lastNotice().actions!;

            expect(details).toEqual(expect.objectContaining({label: 'Release details', primary: true}));
            details.callback!();
            expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/v2.89', '_blank', 'noopener,noreferrer');

            expect(config).toEqual(expect.objectContaining({label: 'View instance configuration', route: Paths.manage.config.static}));
            expect(config.primary).toBeFalsy();
            open.mockRestore();
        });

        it('announces nothing when no upgrade is available', () => {
            setup(true, {...base, current: '1.2.3', latestRelease: release, isUpgradable: false});
            expect(info).not.toHaveBeenCalled();
            expect(retract).toHaveBeenCalledWith(KEY);
        });

        it('announces nothing when there is no release data', () => {
            setup(true, {...base, current: '1.2.3', isUpgradable: true});
            expect(info).not.toHaveBeenCalled();
            expect(retract).toHaveBeenCalledWith(KEY);
        });

        it('refetches the data every hour', () => {
            setup(true);
            vi.advanceTimersByTime(HOUR - 1);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(1);

            vi.advanceTimersByTime(1);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(2);

            vi.advanceTimersByTime(HOUR);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(3);
        });

        it('picks up a newer release on a refetch', () => {
            setup(true);
            versions = {...base, current: '1.2.3', latestRelease: {...release, name: 'v3.0', version: 'v3.0'}, isUpgradable: true};
            vi.advanceTimersByTime(HOUR);
            flush();
            expect(info).toHaveBeenCalledTimes(2);
            expect(lastNotice()).toEqual(expect.objectContaining({key: KEY, revision: 'v3.0'}));
        });

        it('retracts the notice once no upgrade is available anymore', () => {
            setup(true);
            retract.mockClear();
            versions = {...base, current: '2.89', latestRelease: release, isUpgradable: false};
            vi.advanceTimersByTime(HOUR);
            flush();
            expect(retract).toHaveBeenCalledWith(KEY);
            expect(service.isUpgradable()).toBe(false);
        });

        it('drops the data, the notice, and the refetches on logout', () => {
            setup(true);
            retract.mockClear();
            principal.set(undefined);
            flush();
            expect(service.isUpgradable()).toBeUndefined();
            expect(service.latestRelease()).toBeUndefined();
            expect(retract).toHaveBeenCalledWith(KEY);
            expect(vi.getTimerCount()).toBe(0);

            vi.advanceTimersByTime(2 * HOUR);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(1);
        });

        it('keeps a single refetch timer on a switch to another superuser', () => {
            setup(true);
            principal.set({id: 'u2', isSuperuser: true});
            flush();
            expect(vi.getTimerCount()).toBe(1);
        });

        it('drops the data on a switch to a regular user', () => {
            setup(true);
            principal.set({id: 'u2', isSuperuser: false});
            flush();
            expect(service.isUpgradable()).toBeUndefined();
            expect(retract).toHaveBeenCalledWith(KEY);
            expect(vi.getTimerCount()).toBe(0);

            vi.advanceTimersByTime(2 * HOUR);
            flush();
            expect(configVersionsGet).toHaveBeenCalledTimes(1);
        });
    });

    it('starts fetching once a superuser logs in', () => {
        setup();
        principal.set({id: 'u1', isSuperuser: true});
        flush();
        expect(configVersionsGet).toHaveBeenCalledTimes(1);
        expect(lastNotice()).toEqual(expect.objectContaining({key: KEY}));

        vi.advanceTimersByTime(HOUR);
        flush();
        expect(configVersionsGet).toHaveBeenCalledTimes(2);
    });
});
