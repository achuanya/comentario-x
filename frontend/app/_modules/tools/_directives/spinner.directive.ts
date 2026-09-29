import { Directive, effect, input, signal } from '@angular/core';

export type SpinnerSize = 'sm' | 'lg';

const SPINNER_DELAY_MS = 500;

@Directive({
    selector: '[appSpinner]',
    host: {
        '[class.is-spinning-lg]':   'spinnerSize() === "lg" && show()',
        '[class.is-spinning-sm]':   'spinnerSize() === "sm" && show()',
        '[attr.data-spinner-text]': 'spinnerText()',
        '[attr.disabled]':          'show() || disable() ? "true" : undefined',
    },
})
export class SpinnerDirective {

    /** Whether the spinning animation is shown on the component. */
    readonly appSpinner = input(false);

    /** Whether to forcefully disable the component. This property must be used instead of the standard 'disabled' property. */
    readonly disable = input(false);

    /** The size of the spinner animation, default is 'sm'. */
    readonly spinnerSize = input<SpinnerSize>('sm');

    /** Text to display under the spinner, only when spinnerSize === 'lg'. */
    readonly spinnerText = input<string>();

    /** Whether to show the spinner on the host element. */
    readonly show = signal(false);

    constructor() {
        // Delay spinner activation, hide it immediately
        let t: ReturnType<typeof setTimeout>;
        effect(onCleanup => {
            if (this.appSpinner()) {
                t = setTimeout(() => this.show.set(true), SPINNER_DELAY_MS);
            } else {
                this.show.set(false);
            }
            onCleanup(() => clearTimeout(t));
        });
    }
}
