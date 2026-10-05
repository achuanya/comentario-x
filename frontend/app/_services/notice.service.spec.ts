import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { inject, signal, WritableSignal } from '@angular/core';
import { afterEach, vi } from 'vitest';
import { NoticeService } from './notice.service';
import { PrincipalService } from './principal.service';
import { LocalSettingService } from './local-setting.service';
import { mockProvider } from '../_testing/_mocks';

describe('NoticeService', () => {

    let service: NoticeService;
    let localSettingSvc: LocalSettingService;
    let stored: Record<string, any>;
    let principal: WritableSignal<{id: string} | undefined>;

    const setup = (userId?: string, initiallyStored: Record<string, any> = {}) => {
        stored = {...initiallyStored};
        principal = signal(userId ? {id: userId} : undefined);
        TestBed.configureTestingModule({
            providers: [
                provideRouter([
                    {path: 'denied', children: [], canActivate: [() => false]},
                    {
                        path: 'redirect',
                        children: [],
                        canActivate: [() => {
                            inject(NoticeService).error('from-guard');
                            return inject(Router).parseUrl('/target');
                        }],
                    },
                    {path: '**', children: []},
                ]),
                mockProvider(PrincipalService, {principal}),
                mockProvider(LocalSettingService, {
                    storeValue:   vi.fn((k: string, v: any) => stored[k] = v),
                    restoreValue: vi.fn((k: string) => stored[k]),
                }),
            ],
        });
        service         = TestBed.inject(NoticeService);
        localSettingSvc = TestBed.inject(LocalSettingService);
    };

    const navigate = () => TestBed.inject(Router).navigateByUrl(`/p${Math.random()}`);

    afterEach(() => vi.useRealTimers());

    describe('raising and retracting', () => {

        beforeEach(() => setup());

        it('applies defaults, keying a notice by its message ID', () => {
            service.raise({messageId: 'data-saved'});
            expect(service.page()).toEqual([expect.objectContaining(
                {key: 'data-saved', severity: 'info', placement: 'page', lifetime: 'flash', dismissal: 'once'})]);
            expect(service.global()).toEqual([]);
        });

        it('keys a notice without a message ID by its text, then its error code', () => {
            service.raise({message: 'Boom'});
            service.raise({errorCode: 500});
            expect(service.page().map(n => n.key).sort()).toEqual(['Boom', 'error-500']);
        });

        it('replaces a notice with the same key', () => {
            service.error({key: 'k', message: 'one'});
            service.error({key: 'k', message: 'two'});
            expect(service.page().map(n => n.message)).toEqual(['two']);
        });

        it('keeps notices of the same severity with different keys', () => {
            service.error('one');
            service.error('two');
            expect(service.page().length).toBe(2);
        });

        it('orders by severity, then newest first', () => {
            service.success('s1');
            service.error('e1');
            service.info('i1');
            service.error('e2');
            expect(service.page().map(n => n.key)).toEqual(['e2', 'e1', 'i1', 's1']);
        });

        it('places global notices apart', () => {
            service.raise({key: 'g', placement: 'global', lifetime: 'sticky', dismissal: 'none'});
            expect(service.global().map(n => n.key)).toEqual(['g']);
            expect(service.page()).toEqual([]);
        });

        it('makes modal notices sticky', () => {
            service.raise({key: 'm', placement: 'modal', lifetime: 'flash'});
            expect(service.modal().map(n => [n.key, n.lifetime])).toEqual([['m', 'sticky']]);
            expect(service.page()).toEqual([]);
        });

        it('retracts a notice', () => {
            service.info('a');
            service.retract('a');
            expect(service.page()).toEqual([]);
        });

        it('clears a placement', () => {
            service.info('a');
            service.raise({key: 'g', placement: 'global', lifetime: 'sticky'});
            service.clear();
            expect(service.page()).toEqual([]);
            expect(service.global().length).toBe(1);
        });

        it('gives shorthands their lifetimes', () => {
            service.info('i');
            service.success('s');
            service.warning('w');
            service.error('e');
            service.error({messageId: 'x', lifetime: 'sticky'});
            const lt = Object.fromEntries(service.page().map(n => [n.key, n.lifetime]));
            expect(lt).toEqual({i: 'flash', s: 'flash', w: 'route', e: 'route', x: 'sticky'});
        });
    });

    describe('flash notices', () => {

        beforeEach(() => {
            vi.useFakeTimers();
            setup();
        });

        it('go away after the delay', () => {
            service.success('s');
            service.error('e');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY);
            expect(service.page().map(n => n.key)).toEqual(['e']);
        });

        it('stay while paused, and get the full delay again on resume', () => {
            service.success('s');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY - 1);
            service.pauseTimer('s');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY * 2);
            expect(service.page().length).toBe(1);
            service.resumeTimer('s');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY - 1);
            expect(service.page().length).toBe(1);
            vi.advanceTimersByTime(1);
            expect(service.page()).toEqual([]);
        });

        it('restart the delay when raised again', () => {
            service.success('s');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY - 1);
            service.success('s');
            vi.advanceTimersByTime(NoticeService.FLASH_DELAY - 1);
            expect(service.page().length).toBe(1);
        });
    });

    describe('navigation', () => {

        beforeEach(() => setup());

        it('drops notices except sticky and carried over ones, carrying over only once', async () => {
            service.success('flash');
            service.error('route');
            service.success({messageId: 'carried', carryOver: true});
            service.raise({key: 'sticky', lifetime: 'sticky'});
            service.raise({key: 'g-flash', placement: 'global'});
            service.raise({key: 'g-route', placement: 'global', lifetime: 'route'});
            service.raise({key: 'g-carried', placement: 'global', lifetime: 'route', carryOver: true});
            service.raise({key: 'g-sticky', placement: 'global', lifetime: 'sticky'});
            service.raise({key: 'modal', placement: 'modal'});

            await navigate();
            expect(service.page().map(n => n.key).sort()).toEqual(['carried', 'sticky']);
            expect(service.global().map(n => n.key).sort()).toEqual(['g-carried', 'g-sticky']);
            expect(service.modal().length).toBe(1);

            await navigate();
            expect(service.page().map(n => n.key)).toEqual(['sticky']);
            expect(service.global().map(n => n.key)).toEqual(['g-sticky']);
            expect(service.modal().length).toBe(1);
        });

        it('keeps notices when a navigation is rejected', async () => {
            service.error('before');
            expect(await TestBed.inject(Router).navigateByUrl('/denied')).toBe(false);
            expect(service.page().map(n => n.key)).toEqual(['before']);

            // The rejected navigation leaves nothing behind
            service.error('after');
            await navigate();
            expect(service.page()).toEqual([]);
        });

        it('keeps notices raised during a navigation, and carries notices over through its redirects', async () => {
            service.error('before');
            service.success({messageId: 'carried', carryOver: true});

            await TestBed.inject(Router).navigateByUrl('/redirect');
            expect(TestBed.inject(Router).url).toBe('/target');
            expect(service.page().map(n => n.key).sort()).toEqual(['carried', 'from-guard']);

            await navigate();
            expect(service.page()).toEqual([]);
        });

        it('leaves out the actions of a global notice that only lead to the current page', async () => {
            const router = TestBed.inject(Router);
            const cb = () => undefined;
            service.raise({key: 'url', placement: 'global', lifetime: 'sticky', actions: [{label: 'Go', route: '/plans?x=1'}]});
            service.raise({key: 'cmd', placement: 'global', lifetime: 'sticky', actions: [{label: 'Go', route: ['/plans']}]});
            service.raise({key: 'two', placement: 'global', lifetime: 'sticky', actions: [{label: 'Go', route: '/plans'}, {label: 'Or', route: '/x'}]});
            service.raise({key: 'cb',  placement: 'global', lifetime: 'sticky', actions: [{label: 'Go', route: '/plans', callback: cb}]});
            service.raise({key: 'page', actions: [{label: 'Go', route: '/plans'}]});
            const before = service.global();
            expect(before.length).toBe(4);

            // Every notice stays; only the actions with nowhere to go are gone
            await router.navigateByUrl('/plans#top');
            const actions = Object.fromEntries(service.global().map(n => [n.key, n.actions?.map(a => a.label)]));
            expect(actions).toEqual({url: [], cmd: [], two: ['Or'], cb: ['Go']});
            // A notice that loses nothing is the very same object
            expect(service.global().find(n => n.key === 'cb')).toBe(before.find(n => n.key === 'cb'));
            expect(service.page().length).toBe(0); // A flash page notice goes with the navigation anyway

            await navigate();
            expect(service.global().every(n => n.actions?.length)).toBe(true);
        });
    });

    describe('dismissal', () => {

        it('removes a once-dismissible notice until raised again', () => {
            setup('u1');
            service.info('a');
            service.dismiss('a');
            expect(service.page()).toEqual([]);
            service.info('a');
            expect(service.page().length).toBe(1);
            expect(localSettingSvc.storeValue).not.toHaveBeenCalled();
        });

        it('ignores a non-dismissible notice', () => {
            setup('u1');
            service.raise({key: 'a', dismissal: 'none'});
            service.dismiss('a');
            expect(service.page().length).toBe(1);
        });

        it('remembers a persistent dismissal per key and revision', () => {
            setup('u1');
            const raise = (revision: string) =>
                service.raise({key: 'a', revision, placement: 'global', lifetime: 'sticky', dismissal: 'persist'});
            raise('r1');
            service.dismiss('a');
            expect(stored['notice.dismissed.u1']).toEqual(['a@r1']);

            // The same revision stays hidden, a new one shows
            raise('r1');
            expect(service.global()).toEqual([]);
            expect(service.isDismissed('a', 'r1')).toBe(true);
            raise('r2');
            expect(service.global().length).toBe(1);
        });

        it('forgets the dismissals of a notice\'s other revisions', () => {
            setup('u1', {'notice.dismissed.u1': ['a', 'a@r1', 'ab', 'b@r1']});
            service.rememberDismissal('a', 'r2');
            expect(stored['notice.dismissed.u1'].sort()).toEqual(['a@r2', 'ab', 'b@r1']);
            expect(service.isDismissed('a', 'r1')).toBe(false);
            expect(service.isDismissed('ab')).toBe(true);
        });

        it('keeps a dismissal for the session when it can\'t be stored', () => {
            setup('u1');
            vi.mocked(localSettingSvc.storeValue).mockImplementation(() => {
                throw new DOMException('Full', 'QuotaExceededError');
            });
            expect(() => service.rememberDismissal('a')).not.toThrow();
            expect(service.isDismissed('a')).toBe(true);
        });

        it('restores persisted dismissals of the user', () => {
            setup('u1', {'notice.dismissed.u1': ['b'], 'notice.dismissed.u2': ['c']});
            expect(service.isDismissed('b')).toBe(true);
            expect(service.isDismissed('c')).toBe(false);
        });

        it('switches to the dismissals of another user', () => {
            setup('u1', {'notice.dismissed.u1': ['a'], 'notice.dismissed.u2': ['b']});
            expect(service.isDismissed('a')).toBe(true);

            principal.set({id: 'u2'});
            expect(service.isDismissed('a')).toBe(false);
            expect(service.isDismissed('b')).toBe(true);
            service.rememberDismissal('c');
            expect(stored['notice.dismissed.u2'].sort()).toEqual(['b', 'c']);
            expect(stored['notice.dismissed.u1']).toEqual(['a']);

            // Logging out forgets them all, until the user is known again
            principal.set(undefined);
            expect(service.isDismissed('b')).toBe(false);
            principal.set({id: 'u2'});
            expect(service.isDismissed('c')).toBe(true);
        });

        it('doesn\'t store dismissals without a user', () => {
            setup();
            service.rememberDismissal('a');
            expect(service.isDismissed('a')).toBe(true);
            expect(localSettingSvc.storeValue).not.toHaveBeenCalled();
        });
    });

    describe('page outlets', () => {

        beforeEach(() => setup());

        it('tracks whether the page placed one', () => {
            expect(service.hasOwnPageOutlet()).toBe(false);
            const unreg1 = service.registerOwnPageOutlet();
            const unreg2 = service.registerOwnPageOutlet();
            unreg1();
            expect(service.hasOwnPageOutlet()).toBe(true);
            unreg2();
            expect(service.hasOwnPageOutlet()).toBe(false);
        });
    });
});
