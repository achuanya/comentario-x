import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { DONE_DURATION_MS, isProcessingStatus, processingStatus, ProcessingStatus } from './processing-status';

describe('ProcessingStatus', () => {

    let ps: ProcessingStatus;
    let src: Subject<number>;
    /** Injector standing for the status' owner, which can be destroyed. */
    let owner: EnvironmentInjector;

    beforeEach(() => {
        vi.useFakeTimers();
        owner = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
        ps = runInInjectionContext(owner, processingStatus);
        src = new Subject<number>();
    });

    afterEach(() => vi.useRealTimers());

    /** Settled value of the promise, or 'pending'. */
    const settled = async <T>(p: Promise<T>) => {
        let r: T | 'pending' = 'pending';
        p.then(v => r = v, () => undefined);
        await vi.advanceTimersByTimeAsync(0);
        return r;
    };

    it('is created in inactive state', () => {
        expect(ps()).toBe(false);
        expect(ps.done()).toBeUndefined();
    });

    it('is recognised as a processing status', () => {
        expect(isProcessingStatus(ps)).toBe(true);
        expect(isProcessingStatus(signal(false))).toBe(false);
        expect(isProcessingStatus(false)).toBe(false);
    });

    it('is active while an observable runs, and returns its first value', async () => {
        const p = ps.run(src);
        expect(ps()).toBe(true);
        expect(await settled(p)).toBe('pending');

        src.next(42);
        src.next(43);
        expect(await p).toBe(42);
        expect(ps()).toBe(false);
        expect(ps.done()).toBeUndefined();
    });

    it('is active while a promise runs, and returns its result', async () => {
        let resolve!: (v: number) => void;
        const p = ps.run(new Promise<number>(r => resolve = r));
        expect(ps()).toBe(true);

        resolve(42);
        expect(await p).toBe(42);
        expect(ps()).toBe(false);
    });

    it('gets inactive on error, which it passes on', async () => {
        const p = ps.run(throwError(() => 'ouch'), {done: 'data-saved'});
        await expect(p).rejects.toBe('ouch');
        expect(ps()).toBe(false);
        expect(ps.done()).toBeUndefined();
    });

    it('enters no "done" state without options', async () => {
        await ps.run(of(42));
        expect(ps()).toBe(false);
        expect(ps.done()).toBeUndefined();
    });

    describe('with "done"', () => {

        it('stays active through the tick, but returns the result right away', async () => {
            expect(await ps.run(of(42), {done: 'data-saved'})).toBe(42);
            expect(ps()).toBe(true);
            expect(ps.done()).toBe('data-saved');

            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS - 1);
            expect(ps()).toBe(true);

            // Then it's over
            await vi.advanceTimersByTimeAsync(1);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        it('takes the message from a function of the result', async () => {
            await ps.run(of(1), {done: v => v === 1 ? 'data-updated' : 'no-change'});
            expect(ps.done()).toBe('data-updated');
        });

        it('skips the tick when the function returns undefined', async () => {
            expect(await ps.run(of(42), {done: () => undefined})).toBe(42);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        describe('afterDone()', () => {

            it('resolves to true when the tick has run its course', async () => {
                await ps.run(of(42), {done: 'data-saved'});
                const p = ps.afterDone();
                expect(await settled(p)).toBe('pending');
                await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
                expect(await p).toBe(true);
            });

            it('resolves to true right away without a tick', async () => {
                await ps.run(of(42));
                expect(await settled(ps.afterDone())).toBe(true);
                await ps.run(of(42), {done: () => undefined});
                expect(await settled(ps.afterDone())).toBe(true);
            });

            it('resolves to false when the owner is destroyed during the tick, which ends it', async () => {
                await ps.run(of(42), {done: 'data-saved'});
                const p = ps.afterDone();
                owner.destroy();
                expect(await p).toBe(false);
                expect(ps()).toBe(false);
                expect(ps.done()).toBeUndefined();
            });

            it('resolves to false once the owner is destroyed', async () => {
                owner.destroy();
                expect(await ps.afterDone()).toBe(false);
            });

            it('shows no tick when the owner is destroyed before completion', async () => {
                const p = ps.run(src, {done: 'data-saved'});
                owner.destroy();
                src.next(42);
                // The result still arrives, so whatever reflects the server's state can be done
                expect(await p).toBe(42);
                expect(ps()).toBe(false);
                expect(ps.done()).toBeUndefined();
                expect(await ps.afterDone()).toBe(false);
            });

            it('resolves to false when another run cuts the tick short', async () => {
                await ps.run(of(42), {done: 'data-saved'});
                const p = ps.afterDone();
                ps.run(src, {done: 'data-updated'});
                expect(await p).toBe(false);
                expect(ps()).toBe(true);
                expect(ps.done()).toBeUndefined();
            });
        });
    });
});
