import { Dialog } from './dialog';
import { Wrap } from './element-wrap';

/** Dialog subclass that exposes the protected parts the tests need. */
class TestDialog extends Dialog {

    /** Spy invoked from onShow(). */
    readonly shown = jest.fn();

    constructor(parent: Wrap<any>) {
        super(id => `[${id}]`, parent, 'Test dialog');
    }

    close(confirmed?: boolean) {
        this.dismiss(confirmed);
    }

    protected override onShow() {
        this.shown();
    }
}

describe('Dialog', () => {

    let parent: Wrap<HTMLDivElement>;
    let dialog: TestDialog;
    let promise: Promise<TestDialog>;

    /** The dialog box element, if any. */
    const box = () => parent.element.querySelector<HTMLElement>('.comentario-dialog');

    /** The backdrop element, if any. */
    const backdrop = () => parent.element.querySelector<HTMLElement>('.comentario-backdrop');

    /** Simulate the end of the CSS animation currently running on the dialog box. */
    const animationEnd = () => box()!.dispatchEvent(new Event('animationend'));

    /** Make the elements report the given number of running animations, the way a browser would. */
    const withAnimations = (count: number) =>
        (Element.prototype as any).getAnimations = () => new Array(count).fill({});

    /** Create and run a dialog in the parent element. */
    const run = () => {
        dialog = new TestDialog(parent);
        promise = dialog.run(dialog);
    };

    beforeEach(() => {
        // Not implemented by jsdom
        Element.prototype.scrollIntoView = jest.fn();

        parent = Wrap.new('div');
        document.body.appendChild(parent.element);
    });

    afterEach(() => {
        delete (Element.prototype as any).getAnimations;
        parent.element.remove();
    });

    it('renders a modal dialog and a backdrop, fading them in', () => {
        withAnimations(1);
        run();

        expect(box()!.getAttribute('role')).toBe('dialog');
        expect(box()!.getAttribute('aria-modal')).toBe('true');
        expect(box()!.classList).toContain('comentario-fade-in');
        expect(backdrop()!.classList).toContain('comentario-fade-in');
    });

    it('calls onShow once the fade-in is over', () => {
        withAnimations(1);
        run();
        expect(dialog.shown).not.toHaveBeenCalled();

        animationEnd();
        expect(dialog.shown).toHaveBeenCalledTimes(1);
    });

    it('calls onShow right away when nothing is animated', () => {
        withAnimations(0);
        run();
        expect(dialog.shown).toHaveBeenCalledTimes(1);
    });

    it('cleans up and resolves once the fade-out is over', async () => {
        withAnimations(1);
        run();
        animationEnd();

        dialog.close(true);

        // The dialog is still there while it's fading out
        expect(box()!.classList).toContain('comentario-fade-out');
        expect(backdrop()!.classList).toContain('comentario-fade-out');

        animationEnd();
        await expect(promise).resolves.toBe(dialog);
        expect(box()).toBeNull();
        expect(backdrop()).toBeNull();
        expect(dialog.confirmed).toBe(true);
    });

    // Awaiting an animation event that never arrives used to leave the dialog on the screen, with its promise pending
    // forever
    it('cleans up and resolves right away when nothing is animated', async () => {
        withAnimations(0);
        run();

        dialog.close(false);
        await expect(promise).resolves.toBe(dialog);
        expect(box()).toBeNull();
        expect(backdrop()).toBeNull();
        expect(dialog.confirmed).toBe(false);
    });
});
