import { DestroyRef, inject, isSignal, Signal, signal, WritableSignal } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

/** How long the "done" state (a tick on the button) lasts after a successful completion, in milliseconds. */
export const DONE_DURATION_MS = 1000;

/**
 * Options of a processing run that ends, on success, with the "done" state: a tick on the button, lasting
 * DONE_DURATION_MS. The status stays active through it, but the result is passed on as soon as the run completes; what
 * should only happen after the tick, typically navigating elsewhere, waits for afterDone().
 */
export interface ProcessingOptions<T = any> {
    /**
     * ID of the message to announce to assistive technology while done, as understood by ServerMessageComponent, or a
     * function returning it for the last value emitted. A function returning undefined skips the "done" state.
     */
    readonly done: string | ((value: T | undefined) => string | undefined);
}

/**
 * Processing status holder that allows to show a spinner while an Observable is live. It's tied to the lifecycle of
 * its injection context (normally, a component), so it must be created in one.
 */
export interface ProcessingStatus extends Signal<boolean> {

    /** ID of the message to announce while in the "done" state, otherwise undefined. */
    readonly done: Signal<string | undefined>;

    /**
     * Operator function that sets the value of this instance to true upon subscription and back to false when the
     * subscription is completed or errored. With options, a successful completion is followed by the "done" state,
     * during which the value stays true; the values are passed on, and the observable completed, at the completion of
     * the source, the tick going on by itself.
     */
    processing<T>(opts?: ProcessingOptions<T>): (observable: Observable<T>) => Observable<T>;

    /** Subscribe to the provided observable and return its first emitted result, while keeping the status active. */
    runAsync<T>(o: Observable<T>, opts?: ProcessingOptions<T>): Promise<T>;

    /**
     * Wait for the "done" state in progress, if any, to end. Resolves to true when it has run its course (or there was
     * none), or false if it was cut short, by another run or by the owner being destroyed: the user has moved on, and
     * whatever was to follow the tick, such as a navigation, should be skipped.
     */
    afterDone(): Promise<boolean>;
}

/**
 * Whether the given value is a ProcessingStatus instance.
 */
export const isProcessingStatus = (v: unknown): v is ProcessingStatus =>
    isSignal(v) && 'processing' in v && isSignal((v as ProcessingStatus).done);

/**
 * Creates and returns a new instance of ProcessingStatus. Must be called in an injection context.
 */
export function processingStatus(): ProcessingStatus {
    const fn = signal(false) as ProcessingStatus & WritableSignal<boolean>;
    const done = signal<string | undefined>(undefined);
    Object.defineProperty(fn, 'done', {value: done.asReadonly()});

    // The "done" state in progress, if any: its timer and the afterDone() calls waiting for it to end
    let tick: {timer: ReturnType<typeof setTimeout>; waiting: ((ranCourse: boolean) => void)[]} | undefined;
    let destroyed = false;

    /** End the "done" state in progress, if any, telling those waiting for it whether it has run its course. */
    const endTick = (ranCourse: boolean) => {
        if (tick) {
            const {timer, waiting} = tick;
            tick = undefined;
            clearTimeout(timer);
            done.set(undefined);
            fn.set(false);
            waiting.forEach(resolve => resolve(ranCourse));
        }
    };

    // Once the owner is gone, so is the tick, and nothing should follow it
    inject(DestroyRef).onDestroy(() => {
        destroyed = true;
        endTick(false);
    });

    fn.processing = (opts?: ProcessingOptions) =>
        (observable: Observable<any>) =>
            new Observable<any>((subscriber) => {
                // A new run ends the previous one's tick
                endTick(false);
                fn.set(true);

                // With options, values are held back until the source completes, which decides on the "done" state
                const held: any[] = [];
                let finished = false;

                const subscription = observable.subscribe({
                    next: value => opts ? held.push(value) : subscriber.next(value),
                    error: err => {
                        finished = true;
                        fn.set(false);
                        subscriber.error(err);
                    },
                    complete: () => {
                        finished = true;
                        const id = typeof opts?.done === 'function' ? opts.done(held.at(-1)) : opts?.done;
                        if (id && !destroyed) {
                            // Enter the "done" state, still processing
                            done.set(id);
                            tick = {timer: setTimeout(() => endTick(true), DONE_DURATION_MS), waiting: []};
                        } else {
                            fn.set(false);
                        }
                        held.forEach(v => subscriber.next(v));
                        subscriber.complete();
                    },
                });

                return () => {
                    subscription.unsubscribe();
                    // Only an unfinished run is stopped by unsubscribing: a finished one's tick goes on by itself
                    if (!finished) {
                        fn.set(false);
                    }
                };
            });
    fn.runAsync = (o: Observable<any>, opts?: ProcessingOptions) => firstValueFrom(o.pipe(fn.processing(opts)));
    fn.afterDone = () =>
        destroyed ? Promise.resolve(false) :
            tick ? new Promise<boolean>(resolve => tick!.waiting.push(resolve)) :
                Promise.resolve(true);
    return fn;
}
