import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { DONE_DURATION_MS, isProcessingStatus, ProcessingOptions, processingStatus, ProcessingStatus } from './processing-status';

describe('ProcessingStatus', () => {

    let ps: ProcessingStatus;
    let subj: Subject<void>;

    beforeEach(() => {
        ps = processingStatus();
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

        it('stays active through the tick and passes the result on after it', () => {
            run({done: 'data-saved'});
            src.next(42);
            expect(values).toEqual([]);
            expect(ps.done()).toBeUndefined();

            // The tick is part of the processing
            src.complete();
            expect(values).toEqual([]);
            expect(completed).toBe(false);
            expect(ps()).toBe(true);
            expect(ps.done()).toBe('data-saved');

            vi.advanceTimersByTime(DONE_DURATION_MS - 1);
            expect(values).toEqual([]);
            expect(ps()).toBe(true);

            // Once it's over, the result arrives
            vi.advanceTimersByTime(1);
            expect(values).toEqual([42]);
            expect(completed).toBe(true);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });

        it('drops the tick and the result on unsubscribe', () => {
            const sub = run({done: 'data-saved'});
            src.next(42);
            src.complete();
            sub.unsubscribe();
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();

            vi.advanceTimersByTime(DONE_DURATION_MS);
            expect(values).toEqual([]);
            expect(completed).toBe(false);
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

        it('works with asPromise', async () => {
            const p = ps.asPromise(of(42), {done: 'data-saved'});
            expect(ps()).toBe(true);
            expect(ps.done()).toBe('data-saved');
            await vi.advanceTimersByTimeAsync(DONE_DURATION_MS);
            expect(await p).toBe(42);
            expect(ps()).toBe(false);
            expect(ps.done()).toBeUndefined();
        });
    });
});
