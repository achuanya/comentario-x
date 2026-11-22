import { DomainConfigKey, DOMAINS, TEST_PATHS, USERS } from '../../support/cy-utils';
import { EmbedPage } from '../../support/page-objects/embed.page';

context('CAPTCHA', () => {

    const domainId = DOMAINS.localhost.id;

    /** Enable proof of work on the domain. */
    const enablePow = () => cy.backendUpdateDomainExtensions(domainId, [{id: 'comentario.pow'}]);

    /** Assert the given intercepted request carried a solved (rather than the e2e pass) solution. */
    const expectSolved = (alias: `@${string}`) =>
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

            // Let the widget's own login that follows the signup complete: a reset racing it fails to drop the schema
            cy.testSiteIsLoggedIn('Not A Robot');
        });
    });

    context('login', () => {

        /** Fail to log commenter one in via the API the given number of times. */
        const failLogins = (times: number) =>
            Cypress._.times(times, () =>
                cy.request({
                    method:           'POST',
                    url:              '/api/embed/auth/login',
                    body:             {domainId, email: USERS.commenterOne.email, password: 'wrong'},
                    failOnStatusCode: false,
                }).its('status').should('eq', 401));

        /** Log commenter one in via the dialog. */
        const loginViaDialog = () => {
            EmbedPage.profileBarBtnSignIn().click();
            EmbedPage.dialog().find('#comentario-login-form input[name=email]')   .setValue(USERS.commenterOne.email);
            EmbedPage.dialog().find('#comentario-login-form input[name=password]').setValue(USERS.commenterOne.password).type('{enter}');
        };

        beforeEach(() => cy.intercept('POST', '/api/embed/auth/login').as('login'));

        it('requires no challenge before the account has had enough failed attempts', () => {
            enablePow();
            failLogins(2);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true});

            loginViaDialog();
            cy.wait('@login').its('request.headers').should('not.have.property', 'x-comentario-captcha');
            cy.testSiteIsLoggedIn(USERS.commenterOne.name);
            cy.get('@challenge.all').should('have.length', 0);
        });

        it('solves a challenge once the server asks for it', () => {
            enablePow();
            failLogins(3);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true});

            loginViaDialog();
            cy.wait('@login').its('response.body.id').should('eq', 'captcha-required');
            cy.wait('@challenge').its('request.url').should('contain', 'action=login');
            expectSolved('@login');
            cy.testSiteIsLoggedIn(USERS.commenterOne.name);
            EmbedPage.messageBox().should('not.exist');
        });

        it('shows the Turnstile challenge the server asks for, with the site key from the error', () => {
            cy.intercept('GET', 'https://challenges.cloudflare.com/turnstile/v0/api.js*', {
                body: `window.turnstile = {
                    render: function (el, opts) {
                        var b = document.createElement('button');
                        b.id = 'fake-turnstile';
                        b.type = 'button';
                        b.textContent = 'I am human (' + opts.sitekey + ')';
                        b.onclick = function () { opts.callback('pass;action=' + opts.action); };
                        el.appendChild(b);
                        return 'w1';
                    },
                    reset:  function () {},
                    remove: function () {},
                };`,
                headers: {'content-type': 'text/javascript'},
            });
            // Login alone being protected, the page info tells of no CAPTCHA
            cy.backendUpdateDomainExtensions(domainId, [{id: 'cloudflare.turnstile', config: 'siteKey=site-key\nsecret=secret-key'}]);
            cy.backendUpdateDomainConfig(domainId, {[DomainConfigKey.captchaUnregistered]: false, [DomainConfigKey.captchaSignup]: false});
            failLogins(3);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true});

            loginViaDialog();
            cy.wait('@login').its('response.body.id').should('eq', 'captcha-required');
            EmbedPage.dialog().as('captchaDialog').contains('.comentario-dialog-header', 'Verification');
            cy.get('@captchaDialog').find('#fake-turnstile').should('have.text', 'I am human (site-key)').click();
            cy.wait('@login').then(({request, response}) => {
                expect(request.headers['x-comentario-captcha']).eq('pass;action=login');
                expect(response.statusCode).eq(200);
            });
            cy.testSiteIsLoggedIn(USERS.commenterOne.name);
        });
    });

    context('third-party providers', () => {

        /** Stand-in for the Turnstile script: the challenge is a button that solves it for the action rendered with. */
        const fakeTurnstile = `
            window.turnstile = {
                render: function (el, opts) {
                    var b = document.createElement('button');
                    b.id = 'fake-turnstile';
                    b.type = 'button';
                    b.textContent = 'I am human (' + opts.sitekey + ')';
                    b.onclick = function () { opts.callback('pass;action=' + opts.action); };
                    el.appendChild(b);
                    return 'w1';
                },
                reset:  function () {},
                remove: function () {},
            };`;

        /** Stand-in for the reCAPTCHA v3 script, which solves invisibly for the given action. */
        const fakeRecaptcha3 = `
            window.grecaptcha = {
                ready:   function (cb) { cb(); },
                execute: function (siteKey, opts) { return Promise.resolve('pass;action=' + opts.action + ';score=0.9'); },
            };`;

        /** Stand-in for the reCAPTCHA v2 script: the challenge is a checkbox-like button, solving it for no action. */
        const fakeRecaptcha2 = `
            window.grecaptcha = {
                ready:  function (cb) { setTimeout(cb); },
                render: function (el, opts) {
                    var b = document.createElement('button');
                    b.id = 'fake-recaptcha2';
                    b.type = 'button';
                    b.textContent = 'I am not a robot (' + opts.sitekey + ')';
                    b.onclick = function () { opts.callback('pass'); };
                    el.appendChild(b);
                    return 0;
                },
                reset:  function () {},
            };`;

        beforeEach(() => {
            cy.intercept('GET', 'https://challenges.cloudflare.com/turnstile/v0/api.js*', {body: fakeTurnstile, headers: {'content-type': 'text/javascript'}})
                .as('turnstileScript');
            cy.intercept('GET', 'https://www.google.com/recaptcha/api.js*', {body: fakeRecaptcha3, headers: {'content-type': 'text/javascript'}})
                .as('recaptcha3Script');
            cy.intercept('PUT', '/api/embed/comments').as('commentNew');
        });

        it('loads nothing from Turnstile until a protected action', () => {
            cy.backendUpdateDomainExtensions(domainId, [{id: 'cloudflare.turnstile', config: 'siteKey=site-key\nsecret=secret-key'}]);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});
            cy.get('@turnstileScript.all').should('have.length', 0);

            // Submitting shows the challenge in a dialog
            EmbedPage.addComment(undefined, 'Human, honest', true);
            cy.wait('@turnstileScript');
            EmbedPage.dialog().as('captchaDialog').contains('.comentario-dialog-header', 'Verification');
            cy.get('@captchaDialog').find('#fake-turnstile').should('have.text', 'I am human (site-key)').click();

            // The dialog closes, and the comment goes through with the solution
            EmbedPage.dialog().should('not.exist');
            cy.wait('@commentNew').then(({request, response}) => {
                expect(request.headers['x-comentario-captcha']).eq('pass;action=unregisteredComment');
                expect(response.statusCode).eq(200);
            });
            cy.testSiteVerifyNumComments(2);
            cy.get('@challenge.all').should('have.length', 0);
        });

        it('submits nothing when the Turnstile challenge is dismissed', () => {
            cy.backendUpdateDomainExtensions(domainId, [{id: 'cloudflare.turnstile', config: 'siteKey=site-key\nsecret=secret-key'}]);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});

            EmbedPage.addComment(undefined, 'Changed my mind', true);
            EmbedPage.dialog().find('#fake-turnstile').should('be.visible');
            EmbedPage.dialog().find('.comentario-dialog-btn-close').click();
            EmbedPage.dialog().should('not.exist');
            EmbedPage.messageBox().should('contain.text', 'Could not verify you are not a bot');
            cy.get('@commentNew.all').should('have.length', 0);
        });

        it('shows the reCAPTCHA v2 challenge in a dialog', () => {
            cy.intercept('GET', 'https://www.google.com/recaptcha/api.js*', {body: fakeRecaptcha2, headers: {'content-type': 'text/javascript'}})
                .as('recaptcha2Script');
            cy.backendUpdateDomainExtensions(domainId, [{id: 'google.recaptcha2', config: 'siteKey=site-key\nsecret=secret-key'}]);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});
            cy.get('@recaptcha2Script.all').should('have.length', 0);

            // Submitting shows the challenge in a dialog
            EmbedPage.addComment(undefined, 'Not a robot', true);
            cy.wait('@recaptcha2Script').its('request.url').should('contain', 'render=explicit');
            EmbedPage.dialog().as('captchaDialog').contains('.comentario-dialog-header', 'Verification');
            cy.get('@captchaDialog').find('#fake-recaptcha2').should('have.text', 'I am not a robot (site-key)').click();

            // The dialog closes, and the comment goes through with the solution
            EmbedPage.dialog().should('not.exist');
            cy.wait('@commentNew').then(({request, response}) => {
                expect(request.headers['x-comentario-captcha']).eq('pass');
                expect(response.statusCode).eq(200);
            });
            cy.testSiteVerifyNumComments(2);
        });

        it('solves reCAPTCHA v3 without a dialog', () => {
            cy.backendUpdateDomainExtensions(domainId, [{id: 'google.recaptcha3', config: 'siteKey=site-key\nsecret=secret-key'}]);
            cy.testSiteVisit(TEST_PATHS.comments);
            cy.testSiteVerifyLayout({anonymous: true, numComments: 1});

            EmbedPage.addComment(undefined, 'Scored high', true);
            cy.wait('@recaptcha3Script').its('request.url').should('contain', 'render=site-key');
            cy.wait('@commentNew').then(({request, response}) => {
                expect(request.headers['x-comentario-captcha']).eq('pass;action=unregisteredComment;score=0.9');
                expect(response.statusCode).eq(200);
            });
            EmbedPage.dialog().should('not.exist');
            cy.testSiteVerifyNumComments(2);
        });
    });
});
