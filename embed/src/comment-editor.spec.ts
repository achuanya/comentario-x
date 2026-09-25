import { Wrap } from './element-wrap';
import { CommentEditor } from './comment-editor';
import { PageInfo } from './models';

describe('CommentEditor', () => {

    /** Translation function stub. */
    const t = (id: string) => `[${id}]`;

    /** Page data with all optional Markdown features disabled. */
    const pageInfo = {
        baseDocsUrl:      'https://docs.example.com',
        defaultLangId:    'en',
        pageId:           'page-1',
        maxCommentLength: 4096,
    } as PageInfo;

    let editor: CommentEditor;

    /** Return the editor's toolbar element. */
    const toolbar = (): HTMLElement => editor.element.querySelector('[role=toolbar]')!;

    /** Return all controls of the toolbar, in order. */
    const controls = (): HTMLElement[] => Array.from(toolbar().querySelectorAll<HTMLElement>('.comentario-btn'));

    /** Return the textarea of the editor. */
    const textarea = (): HTMLTextAreaElement => editor.element.querySelector('textarea')!;

    /** Return the indices of the controls that are currently a tab stop. */
    const tabStops = (): number[] =>
        controls().map((c, i) => c.getAttribute('tabindex') === '0' ? i : -1).filter(i => i >= 0);

    /** Press the given key on the currently focused element. */
    const press = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
        const e = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init});
        document.activeElement!.dispatchEvent(e);
        return e;
    };

    /** Put the editor into the preview mode, which disables the toolbar. */
    const startPreview = async () => {
        textarea().value = 'Hi';
        textarea().dispatchEvent(new Event('input'));
        editor.element.querySelector<HTMLButtonElement>('.comentario-btn-secondary')!.click();
        // Let the preview promise resolve
        await Promise.resolve();
        await Promise.resolve();
    };

    beforeEach(() => {
        // Keep the draft-saving debounce timer from outliving the test
        jest.useFakeTimers();
        localStorage.clear();
        const parent = Wrap.new('div').appendTo(new Wrap(document.body));
        editor = new CommentEditor(
            t, parent, false, '', pageInfo, () => Promise.resolve(), () => Promise.resolve(), () => Promise.resolve('<p>Hi</p>'));
    });

    afterEach(() => {
        jest.useRealTimers();
        document.body.replaceChildren();
    });

    describe('toolbar', () => {

        it('is a labelled toolbar with a single tab stop on the first control', () => {
            expect(toolbar().getAttribute('aria-label')).toBe('[labelCommentToolbar]');
            expect(controls().length).toBeGreaterThan(1);
            expect(tabStops()).toEqual([0]);
        });

        it('moves focus and the tab stop with arrow keys, Home and End, wrapping around', () => {
            const last = controls().length - 1;
            controls()[0].focus();

            expect(press('ArrowRight').defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(controls()[1]);
            expect(tabStops()).toEqual([1]);

            press('End');
            expect(document.activeElement).toBe(controls()[last]);
            expect(tabStops()).toEqual([last]);

            press('ArrowRight');
            expect(document.activeElement).toBe(controls()[0]);

            press('ArrowLeft');
            expect(document.activeElement).toBe(controls()[last]);

            press('Home');
            expect(document.activeElement).toBe(controls()[0]);
            expect(tabStops()).toEqual([0]);
        });

        it.each(['altKey', 'ctrlKey', 'metaKey', 'shiftKey'])('ignores arrow keys pressed with %s', modifier => {
            controls()[0].focus();
            expect(press('ArrowRight', {[modifier]: true}).defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(controls()[0]);
            expect(tabStops()).toEqual([0]);
        });

        it('ignores unrelated keys', () => {
            controls()[0].focus();
            expect(press('ArrowDown').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(controls()[0]);
        });

        it('stays a single focusable tab stop, marked as disabled, while previewing', async () => {
            controls()[0].focus();
            press('ArrowRight');
            await startPreview();

            expect(controls().every(c => c.getAttribute('aria-disabled') === 'true')).toBe(true);
            expect(tabStops()).toEqual([1]);

            // Arrow keys and commands are inert
            controls()[1].focus();
            expect(press('ArrowRight').defaultPrevented).toBe(false);
            expect(document.activeElement).toBe(controls()[1]);
            controls()[0].click();
            expect(textarea().value).toBe('Hi');
        });
    });
});
