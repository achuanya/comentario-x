import { DOMAINS, TEST_PATHS, USERS } from '../../support/cy-utils';
import { EmbedPage } from '../../support/page-objects/embed.page';

context('Comment height', () => {

    const domainId = DOMAINS.localhost.id;
    const pagePath = TEST_PATHS.comments;

    /** Markdown of a comment that is way higher than the default limit, having a link at the very end. */
    const longMarkdown = new Array(60).fill('Paragraph').join('\n\n') + '\n\n[The end](https://example.com/)';

    /** Full height of the above comment is certainly more than this. */
    const minFullHeight = 1000;

    /** Add a root comment with the given markdown via the API, then open its page. Yields the comment's ID. */
    const addComment = (markdown: string) =>
        cy.commentAddViaApi(domainId, pagePath, null, markdown).its('body.comment.id')
            .then((id: string) => {
                cy.testSiteVisit(pagePath);
                cy.testSiteVerifyNumComments(2);
                return cy.wrap(id, {log: false});
            });

    /** Find and return the text of the comment with the given ID. */
    const text = (id: string) => EmbedPage.commentCard(id).find('> .comentario-card-body');

    /** Find and return the Read more/Show less button of the comment with the given ID. */
    const button = (id: string) => EmbedPage.commentCard(id).find('> .comentario-btn-expand-text');

    const checkClipped = (id: string, height = 300) => {
        // Verify everything at once, since the card can get re-rendered in between
        text(id).should($t => {
            expect($t).to.have.class('comentario-clipped');
            expect($t.outerHeight()).to.eq(height);
        });
        button(id).should('have.text', 'Read more').and('have.attr', 'aria-expanded', 'false');
    };

    const checkExpanded = (id: string) => {
        text(id).should($t => {
            expect($t).not.to.have.class('comentario-clipped');
            expect($t.outerHeight()).to.be.gt(minFullHeight);
        });
        button(id).should('have.text', 'Show less').and('have.attr', 'aria-expanded', 'true');
    };

    /** Set the max-comment-height attribute on the comments element. */
    const setMaxHeight = (value: string) => cy.get('comentario-comments').invoke('attr', 'max-comment-height', value);

    beforeEach(() => {
        cy.backendReset();

        // Comment as a registered user to keep the comments out of moderation
        cy.testSiteLoginViaApi(USERS.commenterOne, pagePath);
        cy.testSiteVerifyLayout({numComments: 1});
    });

    it('leaves a short comment alone', () => {
        addComment('Short').then((id: string) => {
            text(id).should('be.visible').and('not.have.class', 'comentario-clipped');
            button(id).should('not.exist');
        });
    });

    it('clips a long comment, toggling it with the button', () => {
        addComment(longMarkdown).then((id: string) => {
            checkClipped(id);
            button(id).click();
            checkExpanded(id);

            // Collapsing brings the card back into view
            button(id).click();
            checkClipped(id);
            EmbedPage.commentCard(id).should($c => {
                const r = $c[0].getBoundingClientRect();
                expect(r.top).to.be.gte(-1);
                expect(r.top).to.be.lt($c[0].ownerDocument.defaultView!.innerHeight);
            });
        });
    });

    it('clips a long comment arriving via live update', () => {
        cy.commentAddViaApi(domainId, pagePath, null, longMarkdown).its('body.comment.id').then((id: string) => {
            cy.testSiteVerifyNumComments(2);
            checkClipped(id);
        });
    });

    it('keeps the comment expanded, and its spoiler open, after voting', () => {
        cy.testSiteLoginViaApi(USERS.ace, pagePath);
        cy.commentAddViaApi(domainId, pagePath, null, `>! Secret\n\n${longMarkdown}`).its('body.comment.id').then((id: string) => {
            // Vote as another user, since one can't vote for their own comment
            cy.testSiteLoginViaApi(USERS.commenterOne, pagePath);
            cy.testSiteVerifyNumComments(2);
            button(id).click();
            checkExpanded(id);
            EmbedPage.commentSpoilers(id).find('> button').click();
            EmbedPage.commentSpoilers(id).find('> .comentario-spoiler-body').should('be.visible');

            EmbedPage.commentCard(id).find('.comentario-toolbar button[title=Upvote]').click()
                .should('have.attr', 'aria-pressed', 'true');
            checkExpanded(id);
            EmbedPage.commentSpoilers(id).find('> .comentario-spoiler-body').should('be.visible');
        });
    });

    it('clips the text as soon as an opened spoiler makes it too long', () => {
        addComment(`>! ${longMarkdown.replaceAll('\n', '\n>! ')}`).then((id: string) => {
            button(id).should('not.exist');
            EmbedPage.commentSpoilers(id).first().find('> button').click();
            checkClipped(id);
        });
    });

    it('expands a comment opened with a direct link', () => {
        addComment(longMarkdown).then((id: string) => {
            checkClipped(id);

            // Changing nothing but the hash doesn't load the page anew, so a reload is needed
            cy.testSiteVisit(`${pagePath}#comentario-${id}`);
            cy.reload();
            cy.testSiteVerifyNumComments(2);
            checkExpanded(id);
        });
    });

    it('expands a comment just added by the user', () => {
        EmbedPage.addComment(undefined, longMarkdown, false);
        cy.testSiteVerifyNumComments(2);
        cy.commentTree('id').then((cc: Cypress.Comment[]) => checkExpanded(cc[1].id!));
    });

    it('expands a comment when a link in its hidden part gets focused', () => {
        addComment(longMarkdown).then((id: string) => {
            checkClipped(id);
            text(id).find('a').then($a => $a[0].focus());
            checkExpanded(id);

            // The link ends up on the screen
            text(id).find('a').should('be.focused').and($a => {
                const r = $a[0].getBoundingClientRect();
                expect(r.top).to.be.gte(0);
                expect(r.bottom).to.be.lte($a[0].ownerDocument.defaultView!.innerHeight + 1); // Allow for subpixel rounding
            });
        });
    });

    it('reacts to attribute changes', () => {
        addComment(longMarkdown).then((id: string) => {
            checkClipped(id);
            setMaxHeight('200px');
            checkClipped(id, 200);
            setMaxHeight('250');
            checkClipped(id, 250);

            // Zero turns the limit off
            setMaxHeight('0');
            button(id).should('not.exist');
            text(id).should($t => expect($t.outerHeight()).to.be.gt(minFullHeight));

            // An invalid or missing value means the default
            setMaxHeight('foo');
            checkClipped(id);
            setMaxHeight('200px');
            checkClipped(id, 200);
            cy.get('comentario-comments').invoke('removeAttr', 'max-comment-height');
            checkClipped(id);
        });
    });
});
