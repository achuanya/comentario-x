import { computed, Directive, effect, inject, input, isSignal, signal, Signal, untracked } from '@angular/core';
import { isProcessingStatus, ProcessingStatus } from '../../../_utils/processing-status';
import { AnnounceService } from '../../../_services/announce.service';

export type SpinnerSize = 'sm' | 'lg';

const SPINNER_DELAY_MS = 500;

@Directive({
    selector: '[appSpinner]',
    host: {
        '[class.is-spinning-lg]':   'spinnerSize() === "lg" && show()',
        '[class.is-spinning-sm]':   'spinnerSize() === "sm" && show()',
        '[class.is-done]':          'isDone()',
        '[attr.data-spinner-text]': 'spinnerText()',
        '[attr.disabled]':          'show() || disable() ? "true" : undefined',
        '[attr.aria-disabled]':     'isDone() ? "true" : undefined',
    },
})
export class SpinnerDirective {

    private readonly announceSvc = inject(AnnounceService);

    /**
     * Whether the spinning animation is shown on the component: a boolean, or a signal of one. A ProcessingStatus also
     * shows a tick while it's in the "done" state.
     */
    readonly appSpinner = input<boolean | Signal<boolean> | ProcessingStatus>(false);

    /** Whether to forcefully disable the component. This property must be used instead of the standard 'disabled' property. */
    readonly disable = input(false);

    /** The size of the spinner animation, default is 'sm'. */
    readonly spinnerSize = input<SpinnerSize>('sm');

    /** Text to display under the spinner, only when spinnerSize === 'lg'. */
    readonly spinnerText = input<string>();

    /** Whether to show the spinner on the host element. */
    readonly show = signal(false);

    /** Whether the processing is underway, not counting the "done" state that ends it. */
    private readonly busy = computed(() => {
        const v = this.appSpinner();
        return (isSignal(v) ? v() : v) && !this.done();
    });

    /** ID of the message to announce while the processing status is "done", otherwise undefined. */
    private readonly done = computed(() => {
        const v = this.appSpinner();
        return isProcessingStatus(v) ? v.done() : undefined;
    });

    /** Whether to show the tick on the host element. */
    readonly isDone = computed(() => !!this.done());

    constructor() {
        // Delay spinner activation, hide it immediately
        let t: ReturnType<typeof setTimeout>;
        effect(onCleanup => {
            if (this.busy()) {
                t = setTimeout(() => this.show.set(true), SPINNER_DELAY_MS);
            } else {
                this.show.set(false);
            }
            onCleanup(() => clearTimeout(t));
        });

        // Announce the outcome when done
        effect(() => {
            const id = this.done();
            if (id) {
                untracked(() => this.announceSvc.announce(id));
            }
        });
    }
}
