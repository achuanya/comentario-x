/** Handler receiving the full height of an element's content, in pixels, including any part of it that is clipped. */
export type ContentHeightHandler = (height: number) => void;

/**
 * Keeps track of the content height of any number of elements using a single, shared ResizeObserver.
 *
 * All heights are read out before any handler is called, since the handlers are likely to change the layout: alternating
 * the two would force the browser to recalculate it for every single element.
 */
export class HeightWatcher {

    /** Handlers of the watched elements. */
    private readonly handlers = new Map<HTMLElement, ContentHeightHandler>();

    /** Elements that have been resized since the last measurement. */
    private readonly resized = new Set<HTMLElement>();

    /** The observer, if the environment supports it. */
    private readonly observer?: ResizeObserver;

    constructor() {
        if (typeof ResizeObserver === 'function') {
            this.observer = new ResizeObserver(entries => this.onResized(entries));
        }
    }

    /**
     * Start watching the given element. Its handler is called whenever the element is (possibly) resized, until the
     * element is removed from the document or reset() is called.
     */
    watch(el: HTMLElement, handler: ContentHeightHandler) {
        this.handlers.set(el, handler);
        this.observer?.observe(el);
    }

    /**
     * Measure all watched elements right away. Calling this after adding elements to the document allows to adjust them
     * before they're painted for the first time.
     */
    measureAll() {
        this.measure([...this.handlers.keys()]);
    }

    /**
     * Stop watching all elements.
     */
    reset() {
        this.observer?.disconnect();
        this.handlers.clear();
        this.resized.clear();
    }

    private onResized(entries: ResizeObserverEntry[]) {
        // Schedule a measurement unless there's one pending already. It can't be done here, because resizing an observed
        // element from within the observer's callback makes the browser report a "ResizeObserver loop" error on the page
        if (!this.resized.size) {
            requestAnimationFrame(() => {
                const els = [...this.resized];
                this.resized.clear();
                this.measure(els);
            });
        }
        entries.forEach(e => this.resized.add(e.target as HTMLElement));
    }

    private measure(els: HTMLElement[]) {
        els
            .filter(el => {
                // Let go of the elements that are gone from the document
                if (!el.isConnected) {
                    this.observer?.unobserve(el);
                    this.handlers.delete(el);
                }
                return el.isConnected;
            })
            .map(el => ({el, height: el.scrollHeight}))
            // An element that isn't rendered at the moment (e.g. inside collapsed replies) has no height: ignore it, it'll
            // get measured once it's shown again
            .filter(({height}) => height > 0)
            .forEach(({el, height}) => this.handlers.get(el)?.(height));
    }
}
