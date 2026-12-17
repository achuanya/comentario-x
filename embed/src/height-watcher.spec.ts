import { HeightWatcher } from './height-watcher';

describe('HeightWatcher', () => {

    /** Elements currently observed by the (only) fake observer. */
    let observed: Set<Element>;

    /** Simulate resizing of the given elements. */
    let resize: (...els: HTMLElement[]) => void;

    /** Number of observers created. */
    let observerCount: number;

    /** Pending animation frame callbacks. */
    let frames: FrameRequestCallback[];

    let watcher: HeightWatcher;

    /** Run all pending animation frame callbacks. */
    const runFrames = () => frames.splice(0).forEach(f => f(0));

    /** Add an element with the given content height to the document. */
    const addElement = (height: number): HTMLElement => {
        const el = document.createElement('div');
        Object.defineProperty(el, 'scrollHeight', {configurable: true, value: height});
        document.body.append(el);
        return el;
    };

    beforeEach(() => {
        observed = new Set();
        observerCount = 0;
        frames = [];
        (globalThis as any).ResizeObserver = class {
            constructor(cb: (entries: any[]) => void) {
                observerCount++;
                resize = (...els) => cb(els.map(target => ({target})));
            }
            observe(el: Element) {
                observed.add(el);
            }
            unobserve(el: Element) {
                observed.delete(el);
            }
            disconnect() {
                observed.clear();
            }
        };
        jest.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(f => frames.push(f));
        watcher = new HeightWatcher();
    });

    afterEach(() => {
        delete (globalThis as any).ResizeObserver;
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    it('uses one observer for all elements', () => {
        const a = addElement(10);
        const b = addElement(20);
        watcher.watch(a, jest.fn());
        watcher.watch(b, jest.fn());
        expect(observerCount).toBe(1);
        expect([...observed]).toEqual([a, b]);
    });

    it('measures all elements on demand', () => {
        const ha = jest.fn();
        const hb = jest.fn();
        watcher.watch(addElement(10), ha);
        watcher.watch(addElement(20), hb);
        watcher.measureAll();
        expect(ha.mock.calls).toEqual([[10]]);
        expect(hb.mock.calls).toEqual([[20]]);
    });

    it('measures only resized elements, once per frame', () => {
        const a = addElement(10);
        const ha = jest.fn();
        const hb = jest.fn();
        watcher.watch(a, ha);
        watcher.watch(addElement(20), hb);

        resize(a);
        resize(a);
        expect(ha).not.toHaveBeenCalled();
        expect(frames).toHaveLength(1);

        runFrames();
        expect(ha.mock.calls).toEqual([[10]]);
        expect(hb).not.toHaveBeenCalled();

        // The next resize gets handled, too
        resize(a);
        runFrames();
        expect(ha).toHaveBeenCalledTimes(2);
    });

    it('ignores an element that is not rendered, but keeps watching it', () => {
        const a = addElement(0);
        const ha = jest.fn();
        watcher.watch(a, ha);
        watcher.measureAll();
        expect(ha).not.toHaveBeenCalled();
        expect(observed).toContain(a);
    });

    it('lets go of an element removed from the document', () => {
        const a = addElement(10);
        const ha = jest.fn();
        watcher.watch(a, ha);
        a.remove();
        resize(a);
        runFrames();
        expect(ha).not.toHaveBeenCalled();
        expect(observed).not.toContain(a);
    });

    it('stops watching on reset', () => {
        const a = addElement(10);
        const ha = jest.fn();
        watcher.watch(a, ha);
        resize(a);
        watcher.reset();
        runFrames();
        watcher.measureAll();
        expect(ha).not.toHaveBeenCalled();
        expect(observed.size).toBe(0);
    });

    it('still measures on demand when ResizeObserver isn\'t available', () => {
        delete (globalThis as any).ResizeObserver;
        const w = new HeightWatcher();
        const ha = jest.fn();
        w.watch(addElement(10), ha);
        w.measureAll();
        expect(ha.mock.calls).toEqual([[10]]);
    });
});
