import { TEST_PATHS, USERS } from '../../support/cy-utils';
import { EmbedDialogPage, EmbedPage } from '../../support/page-objects/embed.page';

context('Accessibility', () => {

    before(cy.backendReset);

    //------------------------------------------------------------------------------------------------------------------
    // Semantic markup: comments render as a list of list items
    //------------------------------------------------------------------------------------------------------------------

    context('semantic markup', () => {

        it('renders comments as a list', () => {
            cy.testSiteVisit(TEST_PATHS.home);
            cy.testSiteVerifyLayout({numComments: 16, anonymous: true});

            // The comments container is a <ul>
            EmbedPage.comments().should('match', 'ul');

            // Each top-level comment card is a <li>
            EmbedPage.comments().find('> .comentario-card').should('have.length.gte', 1)
                .each(card => expect(card.is('li'), 'card is a list item').to.be.true);

            // Child comments are nested in a <ul> as well
            EmbedPage.root().find('#comentario-ef81dbe5-22f6-4d90-958f-834e6f2cdc63')
                .closest('.comentario-card')
                .find('> .comentario-card-expand-body > .comentario-card-children')
                .should('match', 'ul');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Comment collapse/expand toggler is keyboard-operable and exposes aria-expanded
    //------------------------------------------------------------------------------------------------------------------

    context('comment collapse toggler', () => {

        // Root comment on the home page that has child comments
        const rootId = 'ef81dbe5-22f6-4d90-958f-834e6f2cdc63';

        beforeEach(() => {
            cy.testSiteVisit(TEST_PATHS.home);
            cy.testSiteVerifyLayout({numComments: 16, anonymous: true});
        });

        it('is exposed as a real, focusable button with aria-expanded', () => {
            EmbedPage.cardToggler(rootId)
                .should('match', 'button[type=button]')
                .and('have.attr', 'aria-expanded', 'true')
                .focus().should('have.focus');
        });

        it('names the children list it controls', () => {
            EmbedPage.cardToggler(rootId)
                .should('have.attr', 'aria-label', 'Replies')
                .and('have.attr', 'title', 'Replies')
                .and('have.attr', 'aria-controls', `comentario-${rootId}-children`);

            // The referred element is the card's list of child comments
            EmbedPage.root().find(`#comentario-${rootId}-children`)
                .should('match', 'ul.comentario-card-children');
        });

        // The accessible name must stay put while toggling: only aria-expanded conveys the state
        it('retains its accessible name when toggled', () => {
            EmbedPage.cardToggler(rootId).click({force: true})
                .should('have.attr', 'aria-expanded', 'false')
                .and('have.attr', 'aria-label', 'Replies')
                .and('have.attr', 'title', 'Replies');

            EmbedPage.cardToggler(rootId).click({force: true})
                .should('have.attr', 'aria-expanded', 'true')
                .and('have.attr', 'aria-label', 'Replies')
                .and('have.attr', 'title', 'Replies');
        });

        // The toggler is a thin border strip whose centre is covered by the card body, so interactions are forced
        it('toggles on click', () => {
            EmbedPage.cardToggler(rootId).click({force: true})
                .should('have.attr', 'aria-expanded', 'false')
                .and('have.class', 'comentario-collapsed');

            EmbedPage.cardToggler(rootId).click({force: true})
                .should('have.attr', 'aria-expanded', 'true')
                .and('not.have.class', 'comentario-collapsed');
        });

        // Collapsed children must end up removed from the layout, and not merely made transparent, or they'd stay
        // available to assistive technologies while the toggler reports them collapsed
        it('hides the children it collapses', () => {
            const children = () => EmbedPage.root().find(`#comentario-${rootId}-children`);
            children().should('be.visible');

            EmbedPage.cardToggler(rootId).click({force: true});
            children().should('not.be.visible');

            EmbedPage.cardToggler(rootId).click({force: true});
            children().should('be.visible');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Thread sort buttons: the active one is marked with aria-current
    //------------------------------------------------------------------------------------------------------------------

    context('thread sort buttons', () => {

        const sortBtn = (label: string) => EmbedPage.sortButtons().contains('button', label);

        beforeEach(() => {
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({numComments: 1, anonymous: true});
        });

        it('renders the sort buttons as a list', () => {
            EmbedPage.sortButtons()
                .should('match', 'ul')
                .and('have.attr', 'aria-label', 'Sort by')
                .find('> li > button').should('have.length', 3);
        });

        it('marks exactly one sort button as current', () => {
            EmbedPage.sortButtons().find('button[aria-current="true"]').should('have.length', 1);
        });

        it('moves aria-current to the clicked sort button', () => {
            // Newest becomes current
            sortBtn('Newest').click().should('have.attr', 'aria-current', 'true');
            sortBtn('Oldest').should('not.have.attr', 'aria-current');
            sortBtn('Votes') .should('not.have.attr', 'aria-current');
            EmbedPage.sortButtons().find('button[aria-current="true"]').should('have.length', 1);

            // Oldest becomes current
            sortBtn('Oldest').click().should('have.attr', 'aria-current', 'true');
            sortBtn('Newest').should('not.have.attr', 'aria-current');
            EmbedPage.sortButtons().find('button[aria-current="true"]').should('have.length', 1);
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Dialog: ARIA roles/labelling and focus management
    //------------------------------------------------------------------------------------------------------------------

    context('dialog', () => {

        // Use the RSS dialog as a representative, simple dialog
        const openRssDialog = () => {
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({numComments: 1, anonymous: true});
            EmbedPage.threadToolbarBtnRss().click();
            EmbedPage.dialog().should('be.visible');
        };

        it('is marked up as a modal dialog labelled by its title', () => {
            openRssDialog();

            // The dialog exposes the proper role and modal attributes
            EmbedPage.dialog()
                .should('have.attr', 'role', 'dialog')
                .and('have.attr', 'aria-modal', 'true')
                .and('have.attr', 'aria-labelledby');

            // The title is an <h1> whose ID matches the dialog's aria-labelledby
            EmbedDialogPage.title().should('match', 'h1').and('have.text', 'Comment RSS feed')
                .invoke('attr', 'id')
                .then(titleId =>
                    EmbedPage.dialog().should('have.attr', 'aria-labelledby', titleId));
        });

        it('moves the focus to the close button on open', () => {
            openRssDialog();
            EmbedDialogPage.btnClose().should('be.focused');
        });

        it('restores the focus to the trigger on close', () => {
            openRssDialog();

            // Close with Escape
            EmbedPage.dialog().trigger('keydown', {code: 'Escape'});
            EmbedPage.dialog().should('not.exist');

            // The RSS button that opened the dialog is focused again
            EmbedPage.threadToolbarBtnRss().should('be.focused');
        });

        it('traps the focus on Tab', () => {
            openRssDialog();

            // Tab on the last focusable element (the feed link) wraps back to the first (the close button)
            EmbedDialogPage.body().find('a').last().focus().trigger('keydown', {code: 'Tab'});
            EmbedDialogPage.btnClose().should('be.focused');
        });

        it('traps the focus on Shift+Tab', () => {
            openRssDialog();

            // Shift+Tab on the first focusable element (the close button) wraps to the last (the feed link)
            EmbedDialogPage.btnClose().focus().trigger('keydown', {code: 'Tab', shiftKey: true});
            EmbedDialogPage.body().find('a').last().should('be.focused');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Comment editor: the textarea carries an accessible label
    //------------------------------------------------------------------------------------------------------------------

    context('comment editor', () => {

        it('labels the comment textarea', () => {
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({numComments: 1, anonymous: true});

            // Open the editor and check the textarea's accessible label
            EmbedPage.addCommentPlaceholder().click();
            EmbedPage.editorTextarea().should('have.attr', 'aria-label', 'Comment');
        });

        it('returns the focus to the placeholder when the add-comment editor is cancelled', () => {
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({numComments: 1, anonymous: true});

            // Open the root editor, then cancel it
            EmbedPage.addCommentPlaceholder().click();
            EmbedPage.editorTextarea().should('be.focused').type('{esc}');

            // The placeholder button regains the focus
            EmbedPage.addCommentPlaceholder().should('be.focused');
        });

        it('returns the focus to the Reply button when a reply editor is cancelled', () => {
            const commentId = '0b5e258b-ecc6-4a9c-9f31-f775d88a258b';
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({numComments: 1, anonymous: true});

            // Open a reply editor, then cancel it
            EmbedPage.commentToolbarButton(commentId, 'Reply').click();
            EmbedPage.editorTextarea().should('be.focused').type('{esc}');

            // The Reply button regains the focus
            EmbedPage.commentToolbarButton(commentId, 'Reply').should('be.focused');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Error message box gets an alert role so assistive technologies announce it
    //------------------------------------------------------------------------------------------------------------------

    context('error message', () => {

        it('announces errors via an alert role', () => {
            // Simulate an API comment endpoint failure
            cy.intercept('/api/embed/comments', {statusCode: 500});
            cy.testSiteVisit(TEST_PATHS.comments);

            // The error message box carries role="alert"
            EmbedPage.messageBox().should('be.visible')
                .and('have.class', 'comentario-error')
                .and('have.attr', 'role', 'alert');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Avatar images have a non-empty alt text
    //------------------------------------------------------------------------------------------------------------------

    context('avatar', () => {

        it('provides alt text for avatar images', () => {
            // Captain Ace (root comment on the home page) has a custom avatar
            cy.testSiteVisit(TEST_PATHS.home);
            cy.testSiteVerifyLayout({numComments: 16, anonymous: true});

            EmbedPage.root().find('#comentario-ef81dbe5-22f6-4d90-958f-834e6f2cdc63 .comentario-avatar-img')
                .should('have.attr', 'alt', 'Avatar');
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Axe scans: no WCAG A/AA violations in the widget's main states, in both the default look and the high-contrast
    // mode. Colour contrast is only enforced in the latter (see cy.testSiteCheckA11y())
    //------------------------------------------------------------------------------------------------------------------

    context('Axe check', () => {

        const scans = () => {

            context('anonymous', () => {

                beforeEach(() => {
                    cy.testSiteVisit(TEST_PATHS.home);
                    cy.testSiteVerifyLayout({numComments: 16, anonymous: true});
                });

                it('passes for the comment thread', () => cy.testSiteCheckA11y());

                it('passes for the collapsed comment thread', () => {
                    EmbedPage.cardToggler('ef81dbe5-22f6-4d90-958f-834e6f2cdc63').click({force: true})
                        .should('have.attr', 'aria-expanded', 'false');
                    cy.testSiteCheckA11y();
                });

                it('passes for the comment editor', () => {
                    EmbedPage.addCommentPlaceholder().click();
                    EmbedPage.editorTextarea().should('be.focused').type('Some **bold** text');
                    cy.testSiteCheckA11y();

                    // Check the preview, too
                    EmbedPage.editorBtnPreview().click();
                    EmbedPage.editorPreview().should('be.visible');
                    cy.testSiteCheckA11y();
                });
            });

            context('anonymous dialog', () => {

                beforeEach(() => {
                    cy.testSiteVisit(TEST_PATHS.comments);
                    cy.testSiteVerifyLayout({numComments: 1, anonymous: true});
                });

                it('passes for the login dialog', () => {
                    EmbedPage.profileBarBtnSignIn().click();
                    EmbedPage.dialog().should('be.visible');
                    cy.testSiteCheckA11y();
                });

                it('passes for the signup dialog', () => {
                    EmbedPage.profileBarBtnSignIn().click();
                    EmbedPage.dialog().contains('button', 'Sign up here').click();
                    // Only check the presence: the dialog may still be fading in, which the check fast-forwards
                    EmbedPage.dialog().contains('.comentario-dialog-header', 'Create an account');
                    cy.testSiteCheckA11y();
                });

                it('passes for the RSS dialog', () => {
                    EmbedPage.threadToolbarBtnRss().click();
                    EmbedPage.dialog().should('be.visible');
                    cy.testSiteCheckA11y();
                });
            });

            context('authenticated', () => {

                beforeEach(() => cy.testSiteLoginViaApi(USERS.commenterOne, TEST_PATHS.home));

                it('passes for the comment thread', () => cy.testSiteCheckA11y());

                it('passes for the comment editor', () => {
                    EmbedPage.addCommentPlaceholder().click();
                    EmbedPage.editorTextarea().should('be.focused');
                    cy.testSiteCheckA11y();
                });

                it('passes for the settings dialog', () => {
                    EmbedPage.profileBarBtnSettings().click();
                    EmbedPage.dialog().should('be.visible');
                    cy.testSiteCheckA11y();
                });
            });

            // A moderator gets extra toolbar buttons and badges
            it('passes for a moderator', () => {
                cy.testSiteLoginViaApi(USERS.ace, TEST_PATHS.home);
                cy.testSiteCheckA11y();
            });

            it('passes in dark mode', () => {
                cy.testSiteVisit(TEST_PATHS.darkMode);
                cy.testSiteVerifyLayout({anonymous: true});
                cy.testSiteCheckA11y();
            });

            it('passes for an error message', () => {
                cy.intercept('/api/embed/comments', {statusCode: 500});
                cy.testSiteVisit(TEST_PATHS.comments);
                EmbedPage.messageBox().should('be.visible');
                cy.testSiteCheckA11y();
            });
        };

        context('default look', scans);

        context('high contrast', () => {
            beforeEach(() => cy.emulateMedia([{name: 'prefers-contrast', value: 'more'}]));
            afterEach(() => cy.emulateMedia([]));
            scans();
        });
    });

    //------------------------------------------------------------------------------------------------------------------
    // Forced colours (e.g. Windows' contrast themes) drop backgrounds and shadows, so the widget must mark states
    // otherwise
    //------------------------------------------------------------------------------------------------------------------

    context('forced colours', () => {

        beforeEach(() => {
            cy.emulateMedia([{name: 'forced-colors', value: 'active'}]);
            cy.testSiteVisit(TEST_PATHS.home);
            cy.testSiteVerifyLayout({numComments: 16, anonymous: true});
        });
        afterEach(() => cy.emulateMedia([]));

        it('outlines the current sort button', () => {
            EmbedPage.sortButtons().find('button[aria-current="true"]').should('have.css', 'outline-style', 'solid');
            EmbedPage.sortButtons().find('button:not([aria-current])').should('have.css', 'outline-style', 'none');
        });

        it('outlines badges', () => {
            EmbedPage.root().find('.comentario-badge-moderator').first().should('have.css', 'border-top-style', 'solid');
        });

        it('shows the keyboard focus', () => {
            EmbedPage.threadToolbarBtnRss().focus().should('have.css', 'outline-style', 'solid');
        });

        it('renders native checkboxes', () => {
            EmbedPage.threadToolbarBtnRss().click();
            EmbedPage.dialog().find('input[type=checkbox]').should('have.length.gte', 1)
                .each(cb => expect(cb.css('appearance'), 'checkbox appearance').to.eq('auto'));
        });
    });
});
