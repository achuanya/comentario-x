import { CommentCard, CommentParentMap, CommentRenderingContext } from './comment-card';
import { Comment } from './models';
import { Wrap } from './element-wrap';
import { HeightWatcher } from './height-watcher';

/** Make up a comment with the given ID and parent ID. */
const comment = (id: string, parentId?: string): Comment => ({
    id,
    parentId,
    pageId:      'page',
    markdown:    `Comment ${id}`,
    html:        `<p>Comment ${id}</p>`,
    score:       0,
    isSticky:    false,
    isApproved:  true,
    isPending:   false,
    isDeleted:   false,
    createdTime: '2024-01-01T00:00:00Z',
    direction:   0,
});

describe('CommentParentMap', () => {

    const root     = comment('root');
    const child    = comment('child', 'root');
    const grandkid = comment('grandkid', 'child');

    let map: CommentParentMap;

    beforeEach(() => {
        map = new CommentParentMap();

        // Refill with copies: the map stores the very instances it's given, so the tests would otherwise mutate the
        // comments shared by all of them
        map.refill([{...root}, {...child}, {...grandkid}]);
    });

    describe('commentCount', () => {

        it('counts the comments recursively', () => expect(map.commentCount).toBe(3));

        it('returns 0 for an empty map', () => expect(new CommentParentMap().commentCount).toBe(0));

        // Orphans are still stored in the map, they just never get rendered
        it('ignores a comment whose parent isn\'t in the map', () => {
            map.put(comment('orphan', 'ghost'));
            expect(map.commentCount).toBe(3);
        });
    });

    describe('put', () => {

        it('adds a root comment', () => {
            map.put(comment('newbie'));
            expect(map.commentCount).toBe(4);
            expect(map.findById('newbie')).toBeDefined();
        });

        it('adds a reply to a comment without children yet', () => {
            map.put(comment('newbie', 'grandkid'));
            expect(map.commentCount).toBe(4);
            expect(map.findById('newbie')).toBeDefined();
        });

        it('replaces a comment already stored under the same ID', () => {
            map.put({...comment('child', 'root'), html: '<p>Updated</p>'});
            expect(map.commentCount).toBe(3);
            expect(map.findById('child')?.html).toBe('<p>Updated</p>');

            // The replies of the replaced comment survive
            expect(map.findById('grandkid')).toBeDefined();
        });

        it('retains the card of the comment it replaces', () => {
            const card = {} as never;
            map.findById('child')!.card = card;
            map.put(comment('child', 'root'));
            expect(map.findById('child')?.card).toBe(card);
        });

        it('adds to an empty map', () => {
            const m = new CommentParentMap();
            m.put(root);
            expect(m.commentCount).toBe(1);
        });

        it('appends to the existing siblings', () => {
            map.put(comment('newbie', 'root'));
            expect(map.getListFor('root', false).map(c => c.id)).toEqual(['child', 'newbie']);
        });
    });

    describe('getListFor', () => {

        it('returns the root list for an undefined or null parent ID', () => {
            expect(map.getListFor(undefined, false).map(c => c.id)).toEqual(['root']);
            expect(map.getListFor(null,      false).map(c => c.id)).toEqual(['root']);
        });

        it('returns the child list for a known parent ID', () => {
            expect(map.getListFor('root', false).map(c => c.id)).toEqual(['child']);
        });

        it('returns a detached list for an unknown parent ID when updating isn\'t allowed', () => {
            map.getListFor('nonexistent', false).push(comment('newbie', 'nonexistent'));

            // The map was left alone, so the comment went nowhere
            expect(map.getListFor('nonexistent', false)).toHaveLength(0);
            expect(map.findById('newbie')).toBeUndefined();
        });

        it('stores an empty list for an unknown parent ID when updating is allowed', () => {
            map.getListFor('nonexistent', true).push(comment('newbie', 'nonexistent'));

            // The list is part of the map now, so the comment landed in it
            expect(map.getListFor('nonexistent', false).map(c => c.id)).toEqual(['newbie']);
            expect(map.findById('newbie')).toBeDefined();
        });

        it('initialises an empty map when updating is allowed', () => {
            const m = new CommentParentMap();
            m.getListFor(undefined, true).push(root);
            expect(m.commentCount).toBe(1);
        });

        it('returns an empty list for an empty map when updating isn\'t allowed', () => {
            expect(new CommentParentMap().getListFor(undefined, false)).toHaveLength(0);
        });
    });

    describe('findById', () => {

        it('finds a root comment', () => expect(map.findById('root')?.id).toBe('root'));

        it('finds a nested comment', () => expect(map.findById('grandkid')?.id).toBe('grandkid'));

        it('finds an orphaned comment', () => {
            map.put(comment('orphan', 'ghost'));
            expect(map.findById('orphan')?.id).toBe('orphan');
        });

        it('returns undefined for an unknown ID', () => expect(map.findById('nonexistent')).toBeUndefined());

        it('returns undefined for an empty map', () => expect(new CommentParentMap().findById('root')).toBeUndefined());
    });

    describe('refill', () => {

        it('groups the comments by their parent', () => {
            expect(map.getListFor(undefined, false).map(c => c.id)).toEqual(['root']);
            expect(map.getListFor('root',    false).map(c => c.id)).toEqual(['child']);
            expect(map.getListFor('child',   false).map(c => c.id)).toEqual(['grandkid']);
        });

        it('keeps the original order of the comments sharing a parent', () => {
            map.refill([root, comment('b', 'root'), comment('a', 'root')]);
            expect(map.getListFor('root', false).map(c => c.id)).toEqual(['b', 'a']);
        });

        it('discards the previous content', () => {
            map.refill([comment('other')]);
            expect(map.commentCount)     .toBe(1);
            expect(map.findById('root')) .toBeUndefined();
            expect(map.findById('child')).toBeUndefined();
        });

        it('empties the map when given undefined', () => {
            map.refill(undefined);
            expect(map.commentCount)    .toBe(0);
            expect(map.findById('root')).toBeUndefined();
        });

        it('empties the map when given an empty list', () => {
            map.refill([]);
            expect(map.commentCount).toBe(0);
        });
    });

    describe('replaceComment', () => {

        it('overrides the given properties, retaining the rest', () => {
            const c = map.replaceComment('child', 'root', {html: '<p>Updated</p>'});
            expect(c?.id)      .toBe('child');
            expect(c?.html)    .toBe('<p>Updated</p>');
            expect(c?.markdown).toBe('Comment child');

            // The returned clone is the one stored in the map
            expect(map.findById('child')).toBe(c);
        });

        it('stores a new instance in place of the original', () => {
            const orig = map.findById('child');
            expect(map.replaceComment('child', 'root', {})).not.toBe(orig);
        });

        it('retains the replies of the replaced comment', () => {
            map.replaceComment('child', 'root', {html: '<p>Updated</p>'});
            expect(map.commentCount)         .toBe(3);
            expect(map.findById('grandkid')) .toBeDefined();
        });

        it('carries the card over to the clone', () => {
            const card = {} as never;
            map.findById('child')!.card = card;
            expect(map.replaceComment('child', 'root', {html: ''})?.card).toBe(card);
        });

        it('returns undefined, leaving the map alone, when the comment isn\'t found', () => {
            expect(map.replaceComment('nonexistent', 'root', {html: '<p>Updated</p>'})).toBeUndefined();
            expect(map.commentCount).toBe(3);
        });

        it('returns undefined for a comment stored under another parent', () => {
            expect(map.replaceComment('child', 'grandkid', {html: '<p>Updated</p>'})).toBeUndefined();
            expect(map.findById('child')?.html).toBe('<p>Comment child</p>');
        });

        it('returns undefined for an empty map', () => {
            expect(new CommentParentMap().replaceComment('root', undefined, {html: ''})).toBeUndefined();
        });
    });

    describe('remove', () => {

        it('removes the comment together with its children', () => {
            map.remove(child);
            expect(map.commentCount).toBe(1);
            expect(map.findById('child'))   .toBeUndefined();
            expect(map.findById('grandkid')).toBeUndefined();
        });

        it('removes a root comment', () => {
            map.remove(root);
            expect(map.commentCount).toBe(0);
            expect(map.findById('root')).toBeUndefined();
        });

        // A live update replaces the stored comment with an updated clone, so the instance the caller holds can well be
        // an outdated one by the time the comment is getting removed
        it('removes a comment replaced with a clone in the meantime', () => {
            map.replaceComment('child', 'root', {html: '<p>Updated</p>'});
            map.remove(child);
            expect(map.commentCount).toBe(1);
            expect(map.findById('child'))   .toBeUndefined();
            expect(map.findById('grandkid')).toBeUndefined();
        });

        it('ignores a comment that isn\'t in the map', () => {
            map.remove(comment('whatever', 'root'));
            expect(map.commentCount).toBe(3);
        });

        it('ignores a comment whose parent isn\'t in the map', () => {
            map.remove(comment('whatever', 'nonexistent'));
            expect(map.commentCount).toBe(3);
        });

        it('ignores an empty map', () => {
            const m = new CommentParentMap();
            m.remove(root);
            expect(m.commentCount).toBe(0);
        });

        it('leaves the siblings of the removed comment in place', () => {
            map.put(comment('newbie', 'root'));
            map.remove(child);
            expect(map.getListFor('root', false).map(c => c.id)).toEqual(['newbie']);
        });
    });
});

describe('CommentCard', () => {

    /** Translation function stub. The language ID is passed to Intl, so it has to be a valid locale. */
    const t = (id: string) => id === '_lang' ? 'en' : `[${id}]`;

    /** Make up a rendering context for a tree consisting of the given comments. */
    const context = (comments: Comment[]): CommentRenderingContext => {
        const parentMap = new CommentParentMap();
        parentMap.refill(comments);
        return {
            root:               Wrap.new('div'),
            parentMap,
            commenters:         {},
            commentSort:        'ta',
            canAddComments:     true,
            ownCommentDeletion: true,
            modCommentDeletion: true,
            ownCommentEditing:  true,
            modCommentEditing:  true,
            maxLevel:           10,
            maxCommentHeight:   400,
            heightWatcher:      new HeightWatcher(),
            enableVoting:       true,
            t,
            onGetAvatar:        () => Wrap.new('div'),
            onModerate:         () => Promise.resolve(),
            onDelete:           () => Promise.resolve(),
            onEdit:             () => undefined,
            onReply:            () => undefined,
            onSticky:           () => Promise.resolve(),
            onVote:             () => Promise.resolve(),
        };
    };

    /** Render a card for the comment with the given ID, in a tree made up of the given comments. */
    const card = (id: string, comments: Comment[]): CommentCard =>
        CommentCard.renderChildComments(context(comments), 0).find(c => c.comment.id === id)!;

    /** Return the expand toggler of the given card. */
    const toggler = (c: CommentCard): HTMLElement =>
        c.element.querySelector('.comentario-card-expand-toggler')!;

    describe('expand toggler', () => {

        /** Card of a root comment having one child. */
        let c: CommentCard;

        beforeEach(() => c = card('root', [comment('root'), comment('child', 'root')]));

        it('is a button element controlling the children list', () => {
            expect(toggler(c).tagName).toBe('BUTTON');
            expect(toggler(c).getAttribute('type')).toBe('button');
            expect(toggler(c).getAttribute('aria-controls')).toBe('comentario-root-children');
            expect(c.children!.getAttr('id')).toBe('comentario-root-children');
        });

        it('is initially expanded', () => {
            expect(toggler(c).getAttribute('aria-expanded')).toBe('true');
            expect(toggler(c).classList).not.toContain('comentario-collapsed');
        });

        // The accessible name identifies the controlled content and must stay put while toggling: only aria-expanded
        // conveys the state
        it('retains its accessible name when toggled', () => {
            const names = () => [toggler(c).getAttribute('aria-label'), toggler(c).getAttribute('title')];
            expect(names()).toEqual(['[replies]', '[replies]']);

            toggler(c).click();
            expect(toggler(c).getAttribute('aria-expanded')).toBe('false');
            expect(toggler(c).classList).toContain('comentario-collapsed');
            expect(names()).toEqual(['[replies]', '[replies]']);

            toggler(c).click();
            expect(toggler(c).getAttribute('aria-expanded')).toBe('true');
            expect(toggler(c).classList).not.toContain('comentario-collapsed');
            expect(names()).toEqual(['[replies]', '[replies]']);
        });

        it('is replaced with a spacer, carrying no ARIA state, on a card without children', () => {
            const childless = card('root', [comment('root')]);
            expect(toggler(childless)).toBeNull();
            expect(childless.element.querySelector('.comentario-card-expand-spacer')!.getAttribute('aria-expanded'))
                .toBeNull();
        });
    });

    // Collapsed children must end up hidden and not just transparent, otherwise they stay exposed to assistive
    // technologies while the toggler reports them collapsed
    describe('collapsed children', () => {

        /** Card of a root comment having one child. */
        let c: CommentCard;

        /** Child comment list of the card. */
        let children: HTMLElement;

        /** Simulate the end of the CSS animation currently running on the children. */
        const animationEnd = () => children.dispatchEvent(new Event('animationend'));

        /** Make the children report the given number of running animations, the way a browser would. */
        const withAnimations = (count: number) => (children as any).getAnimations = () => new Array(count).fill({});

        beforeEach(() => {
            c = card('root', [comment('root'), comment('child', 'root')]);
            children = c.children!.element;
        });

        it('are only faded out while the animation is running', () => {
            withAnimations(1);
            toggler(c).click();
            expect(children.classList).toContain('comentario-fade-out');
            expect(children.classList).not.toContain('comentario-hidden');

            animationEnd();
            expect(children.classList).toContain('comentario-hidden');
        });

        it('are hidden right away when nothing is animated', () => {
            withAnimations(0);
            toggler(c).click();
            expect(children.classList).toContain('comentario-hidden');
        });

        it('are revealed again on expansion', () => {
            withAnimations(0);
            toggler(c).click();
            expect(children.classList).toContain('comentario-hidden');

            toggler(c).click();
            expect(children.classList).not.toContain('comentario-hidden');
            expect(children.classList).toContain('comentario-fade-in');
        });

        it('stay visible when expanded before the fade-out is over', () => {
            withAnimations(1);
            toggler(c).click();
            toggler(c).click();

            // The pending handler of the cancelled fade-out must not hide the re-expanded children
            animationEnd();
            expect(children.classList).not.toContain('comentario-hidden');
        });
    });

    describe('text', () => {

        /** Card under test. */
        let c: CommentCard;

        /** Rendering context of the card. */
        let ctx: CommentRenderingContext;

        const body   = () => c.element.querySelector<HTMLElement>('.comentario-card-body')!;
        const button = () => c.element.querySelector<HTMLButtonElement>('.comentario-btn-expand-text');

        /** Render a card for a comment, having a text of the given height. */
        const render = (height: number, commentProps?: Partial<Comment>, ctxProps?: Partial<CommentRenderingContext>) => {
            ctx = {...context([{...comment('root'), ...commentProps}]), ...ctxProps};
            c = CommentCard.renderChildComments(ctx, 1)[0];
            document.body.append(c.element);
            setHeight(height);
        };

        /** Change the height of the rendered text. */
        const setHeight = (height: number) => {
            Object.defineProperty(body(), 'scrollHeight', {configurable: true, value: height});
            ctx.heightWatcher.measureAll();
        };

        /** Verify the text is clipped, or shown in full, and whether there's a button. */
        const check = (clipped: boolean, hasButton: boolean) => {
            expect(body().classList.contains('comentario-clipped')).toBe(clipped);
            expect(body().style.maxHeight).toBe(clipped ? '400px' : '');
            expect(body().style.overflow).toBe(clipped ? 'hidden' : '');
            expect(!!button()).toBe(hasButton);
            if (hasButton) {
                expect(button()!.getAttribute('aria-expanded')).toBe(String(!clipped));
                expect(button()!.innerText).toBe(clipped ? '[actionReadMore]' : '[actionShowLess]');
            }
        };

        const moderator = {isModerator: true} as CommentRenderingContext['principal'];

        beforeEach(() => window.scrollBy = jest.fn());

        afterEach(() => document.body.innerHTML = '');

        it.each([
            {name: 'a short text',                          height: 100,  clipped: false},
            {name: 'a text of exactly the max height',      height: 400,  clipped: false},
            {name: 'a text within the tolerance',           height: 440,  clipped: false},
            {name: 'a text just over the tolerance',        height: 441,  clipped: true},
            {name: 'a long text',                           height: 5000, clipped: true},
            {name: 'a long text with the limit turned off', height: 5000, clipped: false, ctxProps: {maxCommentHeight: 0}},
            {name: 'a long deleted comment',                height: 5000, clipped: false, commentProps: {isDeleted: true}},
            {name: 'a long pending one for its author',     height: 5000, clipped: true,  commentProps: {isPending: true}},
        ])('clips (or not) $name', ({height, clipped, commentProps, ctxProps}) => {
            render(height, commentProps, ctxProps);
            check(clipped, clipped);
        });

        it('is toggled with the button, which controls the text', () => {
            render(1000);
            expect(button()!.getAttribute('aria-controls')).toBe('comentario-root-body');
            expect(body().id).toBe('comentario-root-body');
            button()!.click();
            check(false, true);
            button()!.click();
            check(true, true);
        });

        it('adapts to height changes', () => {
            render(100);
            check(false, false);
            setHeight(1000);
            check(true, true);
            setHeight(200);
            check(false, false);
        });

        it('stays expanded after the comment is updated', () => {
            render(1000);
            button()!.click();
            c.comment = {...c.comment, score: 1, direction: 1};
            check(false, true);
            c.comment = {...c.comment, html: '<p>Another text</p>'};
            check(false, true);
        });

        it('is only re-rendered when changed', () => {
            render(100);
            const p = body().firstChild;
            c.comment = {...c.comment, score: 1, direction: 1};
            expect(body().firstChild).toBe(p);
            c.comment = {...c.comment, html: '<p>Another text</p>'};
            expect(body().innerHTML).toBe('<p>Another text</p>');
        });

        it('is shown in full to a moderator while pending, and stays so once approved', () => {
            render(1000, {isPending: true, isApproved: false}, {principal: moderator});
            check(false, true);
            c.comment = {...c.comment, isPending: false, isApproved: true};
            check(false, true);
        });

        it('loses the button when the comment gets deleted', () => {
            render(1000);
            c.comment = {...c.comment, isDeleted: true};
            check(false, false);
        });

        it('expands when the browser scrolls to something in the hidden part', () => {
            render(1000);
            // The text moves 300 pixels down when its scroll position is reset
            body().firstElementChild!.getBoundingClientRect = () => ({bottom: 1000 - body().scrollTop}) as DOMRect;
            body().scrollTop = 300;
            body().dispatchEvent(new Event('scroll'));
            check(false, true);
            expect(body().scrollTop).toBe(0);
            expect(window.scrollBy).toHaveBeenCalledWith({top: 300, behavior: 'instant'});
        });
    });
});
