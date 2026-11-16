import { DOMAINS, TEST_PATHS, USERS } from '../../support/cy-utils';
import { EmbedPage } from '../../support/page-objects/embed.page';

context('CAPTCHA', () => {

    const domainId = DOMAINS.localhost.id;

    /** Enable proof of work on the domain. */
    const enablePow = () => cy.backendUpdateDomainExtensions(domainId, [{id: 'comentario.pow'}]);

    /** Assert the given intercepted request carried a solved (rather than the e2e pass) solution. */
    const expectSolved = (alias: string) =>
        cy.wait(alias).then(({request, response}) => {
            const token = request.headers['x-comentario-captcha'] as string;
            expect(token).not.to.be.undefined;
            expect(token).not.eq('pass');
            expect(JSON.parse(atob(token))).to.have.keys('algorithm', 'challenge', 'number', 'salt', 'signature');
            expect(response.statusCode).eq(200);
        });

    beforeEach(() => {
        cy.backendReset();

        // Make the pass token unusable, so that the widget has to actually solve the challenges
        cy.backendUpdateCaptchaConfig({passToken: ''});
        cy.intercept('GET', '/api/embed/captcha/challenge*').as('challenge');
    });

    context('unregistered comment', () => {

        beforeEach(() => cy.intercept('PUT', '/api/embed/comments').as('commentNew'));

        it('solves a challenge in a Web Worker before submitting', () => {
            enablePow();
            cy.testSiteVisit(TEST_PATHS.comments, {onBeforeLoad: win => cy.spy(win, 'Worker').as('worker')});
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});

            EmbedPage.addComment(undefined, 'Not a bot', true);
            cy.wait('@challenge').its('request.url').should('contain', 'action=unregisteredComment');
            expectSolved('@commentNew');
            cy.get('@worker').should('have.been.calledOnce');
            cy.testSiteVerifyNumComments(2);
            EmbedPage.messageBox().should('not.exist');
        });

        it('solves a challenge and retries when the server unexpectedly requires one', () => {
            // Load the page before enabling the CAPTCHA, so that the widget doesn't expect one
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});
            enablePow();

            EmbedPage.addComment(undefined, 'Not a bot either', true);

            // The first attempt gets refused, the second one carries a solution
            cy.wait('@commentNew').its('response.body.id').should('eq', 'captcha-required');
            cy.wait('@challenge');
            expectSolved('@commentNew');
            cy.testSiteVerifyNumComments(2);
            EmbedPage.messageBox().should('not.exist');
        });

        it('requires no challenge without the extension', () => {
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});

            EmbedPage.addComment(undefined, 'Unprotected', true);
            cy.wait('@commentNew').its('request.headers').should('not.have.property', 'x-comentario-captcha');
            cy.testSiteVerifyNumComments(2);
            cy.get('@challenge.all').should('have.length', 0);
        });

        it('requires no challenge from a signed-in commenter', () => {
            enablePow();
            cy.testSiteLoginViaApi(USERS.commenterOne, TEST_PATHS.comments);

            EmbedPage.addComment(undefined, 'Signed in', false);
            cy.wait('@commentNew').its('request.headers').should('not.have.property', 'x-comentario-captcha');
            cy.testSiteVerifyNumComments(2);
            cy.get('@challenge.all').should('have.length', 0);
        });
    });

    context('signup', () => {

        it('solves a challenge before signing up', () => {
            enablePow();
            cy.intercept('POST', '/api/embed/auth/signup').as('signup');
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true});

            // Sign up via the dialog
            EmbedPage.profileBarBtnSignIn().click();
            EmbedPage.dialog().contains('button', 'Sign up here').click();
            EmbedPage.dialog().as('signupDialog').contains('.comentario-dialog-header', 'Create an account');
            cy.get('@signupDialog').find('input[name=email]')   .setValue('robot@example.com');
            cy.get('@signupDialog').find('input[name=name]')    .setValue('Not A Robot');
            cy.get('@signupDialog').find('input[name=password]').setValue('Passw0rd!');
            cy.get('@signupDialog').find('button[type=submit]') .click();

            cy.wait('@challenge').its('request.url').should('contain', 'action=signup');
            expectSolved('@signup');
        });
    });
});
