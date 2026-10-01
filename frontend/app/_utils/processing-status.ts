import { isSignal, Signal, signal, WritableSignal } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

/** How long the "done" state (a tick on the button) lasts after a successful completion, in milliseconds. */
export const DONE_DURATION_MS = 2000;

/**
 * Options of a processing run that ends, on success, with the "done" state: a tick on the button, lasting
 * DONE_DURATION_MS. It's part of the run, which stays active meanwhile and passes the result on only after it.
 */
export interface ProcessingOptions<T = any> {
    /**
     * ID of the message to announce to assistive technology while done, as understood by ServerMessageComponent, or a
     * function returning it for the last value emitted. A function returning undefined skips the "done" state.
     */
    readonly done: string | ((value: T | undefined) => string | undefined);
}

/**
 * Processing status holder that allows to show a spinner while an Observable is live.
 */
export interface ProcessingStatus extends Signal<boolean> {

    /** ID of the message to announce while in the "done" state, otherwise undefined. */
    readonly done: Signal<string | undefined>;

    /**
     * Operator function that sets the value of this instance to true upon subscription and back to false when the
     * subscription is completed or errored. With options, a successful completion is followed by the "done" state,
     * and only then are the values passed on and the observable completed.
     */
    processing<T>(opts?: ProcessingOptions<T>): (observable: Observable<T>) => Observable<T>;

    /** Subscribe to the provided observable and return its first emitted result, while keeping the status active. */
    asPromise<T>(o: Observable<T>, opts?: ProcessingOptions<T>): Promise<T>;
}

/**
 * Whether the given value is a ProcessingStatus instance.
 */
export const isProcessingStatus = (v: unknown): v is ProcessingStatus =>
    isSignal(v) && 'processing' in v && isSignal((v as ProcessingStatus).done);

/**
 * Creates and returns a new instance of ProcessingStatus.
 */
export function processingStatus(): ProcessingStatus {
    const fn = signal(false) as ProcessingStatus & WritableSignal<boolean>;
    const done = signal<string | undefined>(undefined);
    Object.defineProperty(fn, 'done', {value: done.asReadonly()});

    fn.processing = (opts?: ProcessingOptions) =>
        (observable: Observable<any>) =>
            new Observable<any>((subscriber) => {
                fn.set(true);

                // With options, values are held back until the "done" state is over
                const held: any[] = [];
                let timer: ReturnType<typeof setTimeout> | undefined;
                const finish = () => {
                    done.set(undefined);
                    fn.set(false);
                    held.forEach(v => subscriber.next(v));
                    subscriber.complete();
                };

                const subscription = observable.subscribe({
                    next: value => opts ? held.push(value) : subscriber.next(value),
                    error: err => {
                        fn.set(false);
                        subscriber.error(err);
                    },
                    complete: () => {
                        const id = typeof opts?.done === 'function' ? opts.done(held.at(-1)) : opts?.done;
                        if (id) {
                            // Enter the "done" state, still processing
                            done.set(id);
                            timer = setTimeout(finish, DONE_DURATION_MS);
                        } else {
                            finish();
                        }
                    },
                });

                return () => {
                    subscription.unsubscribe();
                    clearTimeout(timer);
                    done.set(undefined);
                    fn.set(false);
                };
            });
    fn.asPromise = (o: Observable<any>, opts?: ProcessingOptions) => firstValueFrom(o.pipe(fn.processing(opts)));
    return fn;
}
