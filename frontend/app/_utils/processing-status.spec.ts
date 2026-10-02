import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { DONE_DURATION_MS, isProcessingStatus, ProcessingOptions, processingStatus, ProcessingStatus } from './processing-status';

describe('ProcessingStatus', () => {

    let ps: ProcessingStatus;
    let subj: Subject<void>;
    /** Injector standing for the status' owner, which can be destroyed. */
    let owner: EnvironmentInjector;

    beforeEach(() => {
        owner = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
        ps = runInInjectionContext(owner, processingStatus);
        subj = new Subject<void>();
    });

    it('is created in inactive state', () => {
        expect(ps()).toBe(false);
    });

    it('is active on subscription processing and inactive after completion', async () => {
        subj
            .pipe(ps.processing())
            .subscribe({
                error:    () => assert.fail(),
                next:     () => expect(ps()).toBe(true),
                complete: () => expect(ps()).toBe(false),
            });

        // Right upon subscription active must already be true
        expect(ps()).toBe(true);

        // Issue multiple values
        for (let i = 0; i < 5; i++) {
            subj.next();
        }

        // Complete the observable
        subj.complete();
    });

    it('gets inactive on error', async () => {
        subj
            .pipe(ps.processing())
            .subscribe({
                error:    () => expect(ps()).toBe(false),
                next:     () => assert.fail(),
                complete: () => assert.fail(),
            });

        // Right upon subscription active must already be true
        expect(ps()).toBe(true);

        // Error the observable
        subj.error('ouch');
    });

    it('gets inactive on unsubscribe', () => {
        const sub = subj.pipe(ps.processing()).subscribe();

        // Right upon subscription active must already be true
        expect(ps()).toBe(true);

        // Terminate the subscription
        sub.unsubscribe();
        expect(ps()).toBe(false);
    });

    it('is recognised as a processing status', () => {
        expect(isProcessingStatus(ps)).toBe(true);
        expect(isProcessingStatus(signal(false))).toBe(false);
        expect(isProcessingStatus(false)).toBe(false);
    });

    it('enters no "done" state without options', () => {
        subj.pipe(ps.processing()).subscribe();
        subj.complete();
        expect(ps.done()).toBeUndefined();
    });

    describe('with "done"', () => {

        let values: number[];
        let completed: boolean;
        let src: Subject<number>;

        const run = (opts: ProcessingOptions<number>) =>
            src.pipe(ps.processing(opts)).subscribe({next: v => values.push(v), complete: () => completed = true});

        beforeEach(() => {
            vi.useFakeTimers();
            values = [];
            completed = false;
            src = new Subject<number>();
        });

        afterEach(() => vi.useRealTimers());

        it('stays active through the tick, but passes the result on at completion', () => {
            run({done: 'data-saved'});
            src.next(42);
            expect(values).toEqual([]);
            expect(ps.done()).toBeUndefined();

            // The result arrives at completion, and the tick begins, still part of the processing
            src.complete();
            expect(values).toEqual([42]);
            expect(completed).toBe(true);
            expect(ps()).toBe(true);
            expect(ps.done()).toBe('data-saved');

            vi.advanceTimersByTime(DONE_DURATION_MS - 1);
            expect(ps()).toBe(true);

            // Then it's over
            vi.advanceTimersByTime(1);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        it('drops a run unsubscribed before completion', () => {
            const sub = run({done: 'data-saved'});
            src.next(42);
            sub.unsubscribe();
            expect(ps()).toBe(false);

            src.complete();
            expect(values).toEqual([]);
            expect(completed).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        it('takes the message from a function of the last value', () => {
            run({done: v => v === 1 ? 'data-updated' : 'no-change'});
            src.next(2);
            src.next(1);
            src.complete();
            expect(ps.done()).toBe('data-updated');
        });

        it('skips the tick when the function returns undefined', () => {
            run({done: () => undefined});
            src.next(42);
            src.complete();
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
            expect(values).toEqual([42]);
            expect(completed).toBe(true);
        });

        it('shows no tick on error', () => {
            src.pipe(ps.processing({done: 'data-saved'})).subscribe({error: () => undefined});
            src.error('ouch');
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        it('works with runAsync', async () => {
            const p = ps.runAsync(of(42), {done: 'data-saved'});
            expect(await p).toBe(42);
            // The result is there before the tick is over
            expect(ps()).toBe(true);
            expect(ps.done()).toBe('data-saved');
            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        describe('afterDone()', () => {

            /** Settled value of the promise, or 'pending'. */
            const settled = async (p: Promise<boolean>) => {
                let r: boolean | 'pending' = 'pending';
                p.then(v => r = v);
                await vi.advanceTimersByTimeAsync(0);
                return r;
            };

            it('resolves to true when the tick has run its course', async () => {
                await ps.runAsync(of(42), {done: 'data-saved'});
                const p = ps.afterDone();
                expect(await settled(p)).toBe('pending');
                await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
                expect(await p).toBe(true);
            });

            it('resolves to true right away without a tick', async () => {
                await ps.runAsync(of(42));
                expect(await settled(ps.afterDone())).toBe(true);
                await ps.runAsync(of(42), {done: () => undefined});
                expect(await settled(ps.afterDone())).toBe(true);
            });

            it('resolves to false when the owner is destroyed during the tick, which ends it', async () => {
                await ps.runAsync(of(42), {done: 'data-saved'});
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
                const p = ps.runAsync(src, {done: 'data-saved'});
                owner.destroy();
                src.next(42);
                src.complete();
                // The result still arrives, so whatever reflects the server's state can be done
                expect(await p).toBe(42);
                expect(ps()).toBe(false);
                expect(ps.done()).toBeUndefined();
                expect(await ps.afterDone()).toBe(false);
            });

            it('resolves to false when another run cuts the tick short', async () => {
                await ps.runAsync(of(42), {done: 'data-saved'});
                const p = ps.afterDone();
                run({done: 'data-updated'});
                expect(await p).toBe(false);
                expect(ps()).toBe(true);
                expect(ps.done()).toBeUndefined();
            });
        });
    });
});
