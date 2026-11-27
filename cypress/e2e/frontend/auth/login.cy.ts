import { InstanceConfigKey, PATHS, USERS } from '../../../support/cy-utils';

context('Login', () => {

    beforeEach(() => {
        cy.backendReset();
        cy.visit(PATHS.auth.login);
        cy.isAt(PATHS.auth.login);
        cy.hasTitle('Log in');

        // Aliases
        cy.get('#login-form')                    .as('form');
        cy.get('#email')                         .as('email');
        cy.get('#password')                      .as('password');
        cy.get('button[type=submit]')            .as('submit');
        cy.contains('a', 'Forgot your password?').as('forgotPwdLink');
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(PATHS.auth.login));

    it('redirects authenticated user to Dashboard', () => {
        cy.loginViaApi(USERS.commenterOne, PATHS.auth.login);
        cy.isAt(PATHS.manage.dashboard);
    });

    it('has all necessary controls', () => {
        // Check page content
        cy.get('h1').should('have.text', 'Log in');

        // Check form content
        cy.get('@form').contains('label', 'Your email');
        cy.get('@form').contains('label', 'Password');
        cy.get('@email')        .should('be.visible').should('be.enabled').should('have.value', '');
        cy.get('@password')     .should('be.visible').should('be.enabled').should('have.value', '');
        cy.get('@submit')       .should('be.visible').should('be.enabled').should('have.text',  'Sign in');
        cy.get('@forgotPwdLink').should('be.visible');

        // Check social buttons
        cy.get('app-federated-login').should('be.visible')
            .texts('button')
            .should('arrayMatch', ['Apple', 'Facebook', 'GitHub', 'GitLab', 'Google', 'X (Twitter)']);

        // Check switch to signup
        cy.contains('a', 'Sign up here').click();
        cy.isAt(PATHS.auth.signup);

        // Check switch to forgot password
        cy.visit(PATHS.auth.login);
        cy.get('@forgotPwdLink').click();
        cy.isAt(PATHS.auth.forgotPassword);
    });

    it('validates input', () => {
        // Click on Sign in and get error feedback for each field
        cy.get('@submit').click();
        cy.isAt(PATHS.auth.login);

        // Email
        cy.get('@email').verifyEmailInputValidation();

        // Password
        cy.get('@password').verifyPasswordInputValidation({required: true});
    });

    it('logs user in and out', () => {
        // Try valid users
        cy.login(USERS.root);
        cy.logout();
        cy.login(USERS.ace);
        cy.logout();
        cy.login(USERS.commenterOne);
        cy.logout();

        // Try to log in as a banned user and fail
        cy.login(USERS.banned, {succeeds: false, errNotice: 'user-banned'});
        cy.isAt(PATHS.auth.login);

        // Try to log in as a nonexistent user and fail
        cy.login({email: 'who@knows', password: 'Passw0rd'}, {goTo: false, succeeds: false, errNotice: 'invalid-credentials'});
        cy.isAt(PATHS.auth.login);

        // Try to log in with the wrong password and fail
        cy.login(USERS.ace.withPassword('wrong'), {goTo: false, succeeds: false, errNotice: 'invalid-credentials'});
        cy.isAt(PATHS.auth.login);
    });

    it('locks user after too many attempts', () => {
        // Set max allowed failed attempts to 1
        cy.backendUpdateDynConfig({[InstanceConfigKey.authLoginLocalMaxAttempts]: 1});

        // Try to login with an invalid password, twice
        for (const {} of [1, 2]) {
            cy.login(USERS.ace.withPassword('wrong'), {goTo: false, succeeds: false, errNotice: 'invalid-credentials'});
        }

        // Now try to login again with the correct password: the user is locked
        cy.login(USERS.ace, {goTo: false, succeeds: false, errNotice: 'user-locked'});

        // Open the user properties (as root) and unlock the user account
        cy.loginViaApi(USERS.root, PATHS.manage.users.id(USERS.ace.id).props);
        cy.contains('app-user-properties button', 'Unlock').click().buttonDone('user-is-unlocked');
        cy.logout();

        // The user is able to login again
        cy.login(USERS.ace);
    });

    it('doesn\'t lock user with unlimited failed attempts', () => {
        // Disable locking by setting max allowed failed attempts to 0
        cy.backendUpdateDynConfig({[InstanceConfigKey.authLoginLocalMaxAttempts]: 0});

        // Try to login with an invalid password multiple times
        cy.login(USERS.ace.withPassword('wrong'), {goTo: false, succeeds: false, errNotice: 'invalid-credentials'});
        for (let i = 0; i < 20; i++) {
            cy.get('@submit').click();
            cy.dismissNotice('invalid-credentials');
        }

        // Still able to login with the correct credentials
        cy.login(USERS.ace);
    });

    context('with a CAPTCHA after failed attempts', () => {

        /** Stand-in for the Turnstile script: the challenge is a button that solves it. */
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

        beforeEach(() => {
            cy.backendUpdateCaptchaConfig({passToken: ''});
            cy.intercept('POST', '/api/auth/login').as('login');
            cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
        });

        it('solves proof of work once the server asks for it', () => {
            cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});

            // Fail as many times as it takes, without any challenge
            for (const {} of [1, 2, 3]) {
                cy.login(USERS.ace.withPassword('wrong'), {goTo: false, succeeds: false, errNotice: 'invalid-credentials'});
            }
            cy.get('@challenge.all').should('have.length', 0);

            // Hold up the retry with a solution, as its success leaves the page, taking any error notice along
            let retried = false;
            cy.intercept('POST', '/api/auth/login', req => {
                if (req.headers['x-comentario-captcha']) {
                    retried = true;
                    req.on('response', res => { res.setDelay(2000); });
                }
            });

            // The correct password now takes a solution: the server's request for one goes unreported. By the time the
            // retry is sent, the error has been through the error handling, and the page is still there to show a notice
            cy.get('#email')   .setValue(USERS.ace.email);
            cy.get('#password').setValue(USERS.ace.password);
            cy.get('button[type=submit]').click();
            cy.wrap(null).should(() => expect(retried).true);
            cy.document().then(doc => expect(Array.from(doc.querySelectorAll('app-notice .message-id'), el => el.textContent))
                .not.include('captcha-required'));
            cy.isLoggedIn();
            cy.isAt(PATHS.manage.dashboard);
            cy.get('@login.all').then(calls => {
                const [first, second] = (calls as unknown as any[]).slice(-2);
                expect(first.response.body.id).eq('captcha-required');
                expect(second.request.headers['x-comentario-captcha']).not.to.be.undefined;
                expect(second.response.statusCode).eq(200);
            });
            cy.get('@challenge').its('request.url').should('contain', 'action=login');
        });

        it('renders a visible challenge the server asks for', () => {
            // There's no instance-level Turnstile key in e2e, so fake the server asking for a Turnstile solution
            let asked = false;
            cy.intercept('POST', '/api/auth/login', req => {
                if (!asked) {
                    asked = true;
                    req.reply(403, {id: 'captcha-required', message: 'CAPTCHA solution is required', details: '{"provider":"turnstile","siteKey":"site-key"}'});
                }
            }).as('loginAsked');
            cy.intercept('GET', 'https://challenges.cloudflare.com/turnstile/v0/api.js*', {body: fakeTurnstile, headers: {'content-type': 'text/javascript'}});

            // The first attempt shows the challenge
            cy.get('@email')   .setValue(USERS.ace.email);
            cy.get('@password').setValue(USERS.ace.password);
            cy.get('@submit').click();
            cy.get('#fake-turnstile').should('have.text', 'I am human (site-key)');
            cy.get('#captcha-incomplete').should('be.visible').and('have.text', 'Please complete the CAPTCHA challenge.');
            cy.isAt(PATHS.auth.login);

            // Solve and submit again. The backend requires no CAPTCHA, which it ignores
            cy.get('#fake-turnstile').click();
            cy.get('@submit').click();
            cy.wait('@login').its('request.headers.x-comentario-captcha').should('eq', 'pass;action=login');
            cy.isLoggedIn();
            cy.isAt(PATHS.manage.dashboard);
        });
    });
});
