import { DOMAINS, PATHS, REGEXES, TEST_PATHS, USERS } from '../../../../../support/cy-utils';

context('Comment Properties page', () => {

    const pagePath = PATHS.manage.domains.id(DOMAINS.localhost.id).comments + '/64fb0078-92c8-419d-98ec-7f22c270ef3a';
    const commentText = 'Captain, I\'ve plotted our course, and I suggest we take the eastern route. It\'ll take us a bit longer, but we\'ll avoid any bad weather.';
    const commentHtml = '<p>Captain, I&#39;ve plotted our course, and I suggest we take the eastern route. It&#39;ll take us a bit longer, but we&#39;ll avoid any bad weather.</p>';
    const commentLink = 'http://localhost:8000/#comentario-64fb0078-92c8-419d-98ec-7f22c270ef3a';

    const makeAliases = (markdownTab: boolean, modButtons: boolean, delButton: boolean) => {
        cy.get('app-comment-properties').as('commentProps');

        // Heading
        cy.get('@commentProps').find('h1').should('have.text', 'Comment properties').and('be.visible');

        // Details
        cy.get('@commentProps').find('#commentDetailTable').as('commentDetails');

        // Text tabs
        cy.get('@commentProps').find('#comment-text-tabs').as('commentTabs');
        cy.get('@commentTabs').contains('button', 'Formatted').as('commentTabFormatted')  .should('be.visible').and('have.class', 'active');
        cy.get('@commentTabs').contains('button', 'HTML')     .as('commentTabHtml')       .should('be.visible');
        if (markdownTab) {
            cy.get('@commentTabs').contains('button', 'Markdown').as('commentTabMarkdown').should('be.visible');
        } else {
            cy.get('@commentTabs').contains('button', 'Markdown').should('not.exist');
        }

        // Buttons
        if (modButtons) {
            cy.get('@commentProps').contains('button', 'Approve').as('btnApprove').should('be.visible').and('be.enabled');
            cy.get('@commentProps').contains('button', 'Reject') .as('btnReject') .should('be.visible').and('be.enabled');
        } else {
            cy.get('@commentProps').contains('button', 'Approve').should('not.exist');
            cy.get('@commentProps').contains('button', 'Reject') .should('not.exist');
        }
        if (delButton) {
            cy.get('@commentProps').contains('button', 'Delete').as('btnDelete').should('be.visible').and('be.enabled');
        } else {
            cy.get('@commentProps').contains('button', 'Delete').should('not.exist');
        }
    };

    const delComment = () => {
        cy.get('@btnDelete').click();
        cy.confirmationDialog('Are you sure you want to delete this comment?').dlgButtonClick('Delete comment');
    };

    const checkButtonsActive = (approved: boolean, rejected: boolean, deleted: boolean) => {
        cy.get('@btnApprove').hasClass('active').its(0).should('eq', approved);
        cy.get('@btnReject') .hasClass('active').its(0).should('eq', rejected);
        cy.get('@btnDelete') .hasClass('active').its(0).should('eq', deleted);
    };

    const checkCommentText = (markdown: boolean) => {
        // Formatted text is initially visible
        cy.get('@commentTabFormatted').should('have.class', 'active');
        cy.get('@commentProps').find('.comment-text').should('be.visible').and('have.text', commentText);

        // Check HTML
        cy.get('@commentTabHtml').click().should('have.class', 'active');
        cy.get('@commentProps').find('pre code').should('be.visible').and('have.text', commentHtml);

        // Check Markdown: its value is the same as the text
        if (markdown) {
            cy.get('@commentTabMarkdown').click().should('have.class', 'active');
            cy.get('@commentProps').find('pre code').should('be.visible').and('have.text', commentText);
        }
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        [
            {name: 'superuser',  user: USERS.root,           dest: 'back'},
            {name: 'owner',      user: USERS.ace,            dest: 'back'},
            {name: 'moderator',  user: USERS.king,           dest: 'back'},
            {name: 'commenter',  user: USERS.commenterTwo,   dest: 'back'},
            {name: 'readonly',   user: USERS.commenterThree, dest: 'back'},
            {name: 'non-domain', user: USERS.commenterOne,   dest: 'to Domain Manager', redir: PATHS.manage.domains},
        ]
            .forEach(test =>
                it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                    cy.verifyRedirectsAfterLogin(pagePath, test.user, test.redir)));
    });

    it('stays on the page after reload', () =>
        cy.verifyStayOnReload(pagePath, USERS.commenterTwo));

    context('shows properties', () => {

        it('for superuser', () => {
            cy.loginViaApi(USERS.root, pagePath);
            cy.hasTitle('Comment properties');
            makeAliases(true, true, true);

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Approved'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two (two@blog.com)'],
                ['Author IP',      '239.106.211.148'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'C\nCommenter Two (two@blog.com)'],
            ]);

            // Check buttons
            checkButtonsActive(true, false, false);

            // Check text
            checkCommentText(true);

            // Unapprove the comment
            cy.get('@btnApprove').click();
            checkButtonsActive(false, false, false);

            // Check properties: there's a pending reason, "moderated by" changed
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',                 commentLink],
                ['Parent comment',            '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',               '/'],
                ['Status',                    'Pending'],
                ['Reason for pending status', `Set to pending by ${USERS.root.name} <${USERS.root.email}>`],
                ['Score',                     '4'],
                ['Sticky',                    'No'],
                ['Created',                   REGEXES.datetime],
                ['Created by',                'C\nCommenter Two (two@blog.com)'],
                ['Author IP',                 '239.106.211.148'],
                ['Author country',            'GB — United Kingdom'],
                ['Moderated',                 REGEXES.datetime],
                ['Moderated by',              'R\nRoot (root@comentario.app)' + 'You'],
            ]);

            // Re-approve the comment
            cy.get('@btnApprove').click();
            checkButtonsActive(true, false, false);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Approved');

            // Reject the comment
            cy.get('@btnReject').click();
            checkButtonsActive(false, true, false);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Rejected');

            // Unreject the comment
            cy.get('@btnReject').click();
            checkButtonsActive(false, false, false);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Pending');

            // Delete the comment - all buttons and the text tabs disappear
            delComment();
            cy.get('@btnApprove') .should('not.exist');
            cy.get('@btnReject')  .should('not.exist');
            cy.get('@btnDelete')  .should('not.exist');
            cy.get('@commentTabs').should('not.exist');

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Deleted'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two (two@blog.com)'],
                ['Author IP',      '239.106.211.148'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'R\nRoot (root@comentario.app)' + 'You'],
                ['Deleted',        REGEXES.datetime],
                ['Deleted by',     'R\nRoot (root@comentario.app)' + 'You'],
            ]);
        });

        it('for owner user', () => {
            cy.loginViaApi(USERS.ace, pagePath);
            makeAliases(true, true, true);

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Approved'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two (two@blog.com)'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'C\nCommenter Two'],
            ]);

            // Check buttons
            checkButtonsActive(true, false, false);

            // Check text
            checkCommentText(true);

            // Unapprove the comment
            cy.get('@btnApprove').click();
            checkButtonsActive(false, false, false);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Pending');

            // Check properties: there's a pending reason, "moderated by" changed
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',                 commentLink],
                ['Parent comment',            '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',               '/'],
                ['Status',                    'Pending'],
                ['Reason for pending status', `Set to pending by ${USERS.ace.name} <${USERS.ace.email}>`],
                ['Score',                     '4'],
                ['Sticky',                    'No'],
                ['Created',                   REGEXES.datetime],
                ['Created by',                'C\nCommenter Two (two@blog.com)'],
                ['Author country',            'GB — United Kingdom'],
                ['Moderated',                 REGEXES.datetime],
                ['Moderated by',              'Captain Ace' + 'You'],
            ]);

            // Delete the comment - all buttons and the text disappear
            delComment();
            cy.get('@btnApprove') .should('not.exist');
            cy.get('@btnReject')  .should('not.exist');
            cy.get('@btnDelete')  .should('not.exist');
            cy.get('@commentTabs').should('not.exist');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Deleted');

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Deleted'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two (two@blog.com)'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'Captain Ace' + 'You'],
                ['Deleted',        REGEXES.datetime],
                ['Deleted by',     'Captain Ace' + 'You'],
            ]);
        });

        it('for moderator user', () => {
            cy.loginViaApi(USERS.king, pagePath);
            makeAliases(true, true, true);

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Approved'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
            ]);

            // Check buttons
            checkButtonsActive(true, false, false);

            // Check text
            checkCommentText(true);

            // Unapprove the comment
            cy.get('@btnApprove').click();
            checkButtonsActive(false, false, false);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Pending');

            // Check properties: there's a pending reason, "moderated by" changed
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',                 commentLink],
                ['Parent comment',            '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',               '/'],
                ['Status',                    'Pending'],
                ['Reason for pending status', `Set to pending by ${USERS.king.name} <${USERS.king.email}>`],
                ['Score',                     '4'],
                ['Sticky',                    'No'],
                ['Created',                   REGEXES.datetime],
                ['Created by',                'C\nCommenter Two'],
                ['Author country',            'GB — United Kingdom'],
                ['Moderated',                 REGEXES.datetime],
                ['Moderated by',              'E\nEngineer King' + 'You'],
            ]);

            // Delete the comment - all buttons and the text disappear
            delComment();
            cy.get('@btnApprove') .should('not.exist');
            cy.get('@btnReject')  .should('not.exist');
            cy.get('@btnDelete')  .should('not.exist');
            cy.get('@commentTabs').should('not.exist');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Deleted');

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Deleted'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two'],
                ['Author country', 'GB — United Kingdom'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'E\nEngineer King' + 'You'],
                ['Deleted',        REGEXES.datetime],
                ['Deleted by',     'E\nEngineer King' + 'You'],
            ]);
        });

        it('for commenter who is comment author', () => {
            cy.loginViaApi(USERS.commenterTwo, pagePath);
            makeAliases(true, false, true);

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Approved'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two' + 'You'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'C\nCommenter Two' + 'You'],
            ]);

            // Check text
            checkCommentText(true);

            // Delete the comment - the button and the text disappear
            delComment();
            cy.get('@btnDelete')  .should('not.exist');
            cy.get('@commentTabs').should('not.exist');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Deleted');

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Deleted'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two' + 'You'],
                ['Moderated',      REGEXES.datetime],
                ['Moderated by',   'C\nCommenter Two' + 'You'],
                ['Deleted',        REGEXES.datetime],
                ['Deleted by',     'C\nCommenter Two' + 'You'],
            ]);
        });

        it('for another commenter', () => {
            cy.loginViaApi(USERS.commenterThree, pagePath);
            makeAliases(false, false, false);

            // Check properties
            cy.get('@commentDetails').dlTexts().should('matrixMatch', [
                ['Permalink',      commentLink],
                ['Parent comment', '788c0b17-a922-4c2d-816b-98def34a0008'],
                ['Domain page',    '/'],
                ['Status',         'Approved'],
                ['Score',          '4'],
                ['Sticky',         'No'],
                ['Created',        REGEXES.datetime],
                ['Created by',     'C\nCommenter Two'],
            ]);

            // Check text
            checkCommentText(false);
        });
    });

    context('moderation links in notification emails', () => {

        /** Actions of the moderation links a pending comment's notification email carries. */
        type ModAction = 'approve' | 'reject' | 'delete';

        beforeEach(() => {
            // Add an anonymous comment, which goes pending and gets the moderators notified
            cy.commentAddViaApi(DOMAINS.localhost.id, TEST_PATHS.comments, undefined, 'Moderate me')
                .its('body.comment.id').as('commentId');

            // Collect the moderation links from the email the domain owner got
            cy.backendGetSentEmails()
                .then(mails => {
                    const mail = mails.find(m => m.headers['To'] === USERS.ace.email);
                    expect(mail, 'notification email to the owner').not.undefined;
                    const links = Object.fromEntries(
                        [...mail!.body.matchAll(/href="([^"]*\?action=(approve|reject|delete))"/g)].map(m => [m[2], m[1]]));
                    expect(links).to.have.all.keys('approve', 'reject', 'delete');
                    return links as Record<ModAction, string>;
                })
                .as('links');
        });

        /** Follow the moderation link for the given action, logged in as the owner. */
        const follow = (action: ModAction) =>
            cy.get<Record<ModAction, string>>('@links').then(links => {
                cy.loginViaApi(USERS.ace, links[action]);
                makeAliases(true, true, true);
            });

        /** Fetch the comment's status straight from the backend, so the UI isn't the only witness. */
        const backendStatus = () =>
            cy.get<string>('@commentId')
                .then(id => cy.request(`/api/comments/${id}`))
                .its('body.comment')
                .then(c => c.isDeleted ? 'deleted' : c.isPending ? 'pending' : c.isApproved ? 'approved' : 'rejected');

        it('points to the comment\'s properties page', () => {
            cy.get<Record<ModAction, string>>('@links').then(links =>
                cy.get<string>('@commentId').then(id =>
                    Object.entries(links).forEach(([action, url]) =>
                        expect(url).eq(`${Cypress.config().baseUrl}${PATHS.manage.domains.id(DOMAINS.localhost.id).comments}/${id}?action=${action}`))));
        });

        it('approves the comment', () => {
            follow('approve');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Approved');
            checkButtonsActive(true, false, false);
            backendStatus().should('eq', 'approved');

            // Coming back with the same link doesn't undo it
            cy.reload();
            makeAliases(true, true, true);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Approved');
            backendStatus().should('eq', 'approved');
        });

        it('rejects the comment', () => {
            follow('reject');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Rejected');
            checkButtonsActive(false, true, false);
            backendStatus().should('eq', 'rejected');

            // Coming back with the same link doesn't undo it
            cy.reload();
            makeAliases(true, true, true);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Rejected');
            backendStatus().should('eq', 'rejected');
        });

        it('deletes the comment once confirmed', () => {
            follow('delete');
            cy.confirmationDialog('Are you sure you want to delete this comment?').dlgButtonClick('Delete comment');
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Deleted');
            cy.get('@commentProps').contains('button', 'Delete').should('not.exist');
            backendStatus().should('eq', 'deleted');
        });

        it('doesn\'t delete the comment when not confirmed', () => {
            follow('delete');
            cy.confirmationDialog('Are you sure you want to delete this comment?').dlgCancel();
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Pending');
            backendStatus().should('eq', 'pending');
        });

        it('applies the action after a logged-out moderator logs in', () => {
            cy.get<Record<ModAction, string>>('@links').then(links => {
                cy.visit(links.approve);
                cy.isAt(PATHS.auth.login);
                cy.login(USERS.ace, {goTo: false, redirectPath: links.approve.replace(Cypress.config().baseUrl!, '')});
            });
            makeAliases(true, true, true);
            cy.get('@commentDetails').ddItem('Status').should('have.text', 'Approved');
            backendStatus().should('eq', 'approved');
        });
    });
});
