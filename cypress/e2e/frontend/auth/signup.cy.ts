import { InstanceConfigKey, PATHS, USERS } from '../../../support/cy-utils';

context('Signup', () => {

    beforeEach(cy.backendReset);

    it('is unavailable when disabled in configuration', () => {
        // Disable registrations and visit the page
        cy.backendUpdateDynConfig({[InstanceConfigKey.authSignupEnabled]: false});
        cy.visit(PATHS.auth.signup);

        // There's a banner
        cy.contains('app-signup app-notice', 'Sign-up closed').should('be.visible');

        // No form
        cy.get('#signupForm').should('not.exist');

        // There's a login link though
        cy.contains('app-signup a', 'Already have an account?').click();
        cy.isAt(PATHS.auth.login);
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(PATHS.auth.signup));

    it('redirects authenticated user to Dashboard', () => {
        cy.loginViaApi(USERS.commenterOne, PATHS.auth.signup);
        cy.isAt(PATHS.manage.dashboard);
    });

    context('when enabled', () => {

        /** Signup as provided user via the UI. */
        const signup = (user: Partial<Cypress.User>) => {
            cy.get('@email')   .setValue(user.email)   .isValid();
            cy.get('@password').setValue(user.password).isValid();
            cy.get('@name')    .setValue(user.name)    .isValid();
            cy.get('@submit').click();
        };

        beforeEach(() => {
            cy.visit(PATHS.auth.signup);
            cy.isAt(PATHS.auth.signup);
            cy.hasTitle('Sign up');

            // Check page content
            cy.get('app-signup').as('signup');
            cy.get('@signup').find('h1').should('have.text', 'Sign up').and('be.visible');

            // Signup form
            cy.get('@signup').find('#signupForm')      .as('form');
            cy.get('@form').find('#email')             .as('email')   .should('be.visible').should('be.enabled').should('have.value', '');
            cy.get('@form').find('#password')          .as('password').should('be.visible').should('be.enabled').should('have.value', '');
            cy.get('@form').find('#name')              .as('name')    .should('be.visible').should('be.enabled').should('have.value', '');
            cy.get('@form').find('button[type=submit]').as('submit')  .should('be.visible').should('be.enabled').should('have.text',  'Sign up');
        });

        it('has all necessary controls', () => {
            // Check form content
            cy.get('@form').contains('label', 'Your email');
            cy.get('@form').contains('label', 'Password');
            cy.get('@form').contains('label', 'Your name');

            // Check consent
            cy.get('@form').contains('By signing up, you agree to our Terms of Service and Privacy Policy.').as('consent');
            cy.get('@consent').contains('a', 'Terms of Service')
                .should('be.anchor', /\/en\/legal\/tos\/$/, {newTab: true, noOpener: true, noReferrer: false, noFollow: false});
            cy.get('@consent').contains('a', 'Privacy Policy')
                .should('be.anchor', /\/en\/legal\/privacy\/$/, {newTab: true, noOpener: true, noReferrer: false, noFollow: false});

            // Check social buttons
            cy.get('app-federated-login').should('be.visible')
                .texts('button')
                .should('arrayMatch', ['Apple', 'Facebook', 'GitHub', 'GitLab', 'Google', 'X (Twitter)']);

            // Check switch to login
            cy.contains('a', 'Log in here').click();
            cy.isAt(PATHS.auth.login);
        });

        it('validates input', () => {
            // Click on Sign up and get error feedback for each field
            cy.get('@submit').click();
            cy.isAt(PATHS.auth.signup);

            // Email
            cy.get('@email').verifyEmailInputValidation();

            // Password
            cy.get('@password').verifyPasswordInputValidation({required: true, strong: true});

            // Name
            cy.get('@name').verifyTextInputValidation(2, 63, true);
        });

        it('allows user to sign up with confirmation', () => {
            // Sign up
            const user = {email: 'test@example', name: 'Imp', password: 'Passw0rd'};
            signup(user);

            // We're still on the signup page
            cy.noNotice();
            cy.isAt(PATHS.auth.signup);
            cy.get('#signup-complete').should('be.visible')
                .should('contain.text', 'Your registration is almost complete!');

            // Try to login and fail because the email isn't confirmed
            cy.login(user, {goTo: true, succeeds: false, errNotice: 'email-not-confirmed'});

            // Fetch the sent email: there must be exactly one
            cy.backendHasEmails({
                to:      'test@example',
                from:    'noreply@localhost',
                subject: 'Confirm Your Email',
                inBody: [
                    'You&#39;ve received this email because you (or someone else) registered this email address in our service.',
                    'You recently registered a new Comentario account with this email address.',
                    'If you wish to complete registration, please click the button below.',
                ],
            })
                .its(0).then(m => {
                    // An account email shows the Comentario logo
                    expect(m.body).contains('<title>Confirm Your Email</title>').and.contains('cid:logo.png');
                    expect(m.embedFiles).length(1);

                    // Extract a confirmation link from the body
                    const matches = m.body.match(/http:\/\/localhost:8080\/api\/auth\/confirm\?access_token=[^"]+/g);
                    expect(matches).length(1);

                    // Confirm user's email address by following the link
                    cy.visit(matches[0]);
                });

            // There's a success notice
            cy.dismissNotice('email-confirmed');

            // We're at the login page. Login, now successfully
            cy.isAt(PATHS.auth.login, {ignoreQuery: true});
            cy.login(user, {goTo: false});
        });

        context('with a CAPTCHA', () => {

            /** Stand-in for the Turnstile script: the challenge is a button that solves it. */
            const fakeTurnstile = `
                window.turnstile = {
                    render: function (el, opts) {
                        var b = document.createElement('button');
                        b.id = 'fake-turnstile';
                        b.type = 'button';
                        b.textContent = 'I am human';
                        b.onclick = function () { opts.callback('pass;action=' + opts.action); };
                        el.appendChild(b);
                        return 'w1';
                    },
                    reset:  function () {},
                    remove: function () {},
                };`;

            /** Reload the page, picking up the changed config, and re-alias the form elements. */
            const reload = () => {
                cy.reload();
                cy.get('#signupForm')                     .as('form');
                cy.get('#signupForm #email')              .as('email');
                cy.get('#signupForm #password')           .as('password');
                cy.get('#signupForm #name')               .as('name');
                cy.get('#signupForm button[type=submit]') .as('submit');
            };

            beforeEach(() => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authSignupConfirmUser]: false});
                cy.backendUpdateCaptchaConfig({passToken: ''});
                cy.intercept('POST', '/api/auth/profile').as('signup');
            });

            it('solves proof of work before signing up', () => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});
                cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
                reload();

                signup({email: 'robot@example.com', name: 'Robot', password: 'Passw0rd'});
                cy.wait('@challenge').its('request.url').should('contain', 'action=signup');
                cy.wait('@signup').its('response.statusCode').should('eq', 200);
                cy.isAt(PATHS.auth.login);
            });

            it('solves proof of work the server unexpectedly asks for, without reporting it', () => {
                // The page loads without a CAPTCHA, which gets turned on behind its back
                reload();
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});
                cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
                // Hold up the retry, as its success leaves the page, taking any error notice along
                let retried = false;
                let calls = 0;
                cy.intercept('POST', '/api/auth/profile', req => {
                    if (++calls > 1) {
                        retried = true;
                        req.on('response', res => { res.setDelay(2000); });
                    }
                });

                // The server's request for a solution goes unreported
                signup({email: 'robot@example.com', name: 'Robot', password: 'Passw0rd'});
                cy.wait('@signup').its('response.body.id').should('eq', 'captcha-required');
                cy.wait('@challenge').its('request.url').should('contain', 'action=signup');
                // By the time the retry is sent, the error has been through the error handling, and the retry's response is
                // held up, so the page is still there to show a notice
                cy.wrap(null).should(() => expect(retried).true);
                cy.document().then(doc => expect(Array.from(doc.querySelectorAll('app-notice .message-id'), el => el.textContent))
                    .not.include('captcha-required'));
                cy.wait('@signup').then(({request, response}) => {
                    expect(request.headers['x-comentario-captcha']).not.to.be.undefined;
                    expect(response.statusCode).eq(200);
                });
                cy.isAt(PATHS.auth.login);
            });

            it('shows an error when the solution is refused', () => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});
                cy.intercept('POST', '/api/auth/profile', req => req.headers['x-comentario-captcha'] = 'garbage');
                reload();

                signup({email: 'robot@example.com', name: 'Robot', password: 'Passw0rd'});
                cy.dismissNotice('captcha-failed');
                cy.isAt(PATHS.auth.signup);
            });

            it('renders nothing when not required for signing up', () => {
                cy.backendUpdateDynConfig({
                    [InstanceConfigKey.authCaptchaProvider]: 'pow',
                    [InstanceConfigKey.authCaptchaSignup]:   false,
                });
                cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
                reload();

                signup({email: 'robot@example.com', name: 'Robot', password: 'Passw0rd'});
                cy.wait('@signup').its('request.headers').should('not.have.property', 'x-comentario-captcha');
                cy.get('@challenge.all').should('have.length', 0);
            });

            it('requires solving a visible challenge first', () => {
                // There's no instance-level Turnstile key in e2e, so fake the config the page gets
                cy.intercept('GET', '/api/config', req => req.continue(res => {
                    res.body.staticConfig.captcha = {provider: 'turnstile', siteKey: 'site-key', actions: ['signup']};
                }));
                cy.intercept('GET', 'https://challenges.cloudflare.com/turnstile/v0/api.js*', {body: fakeTurnstile, headers: {'content-type': 'text/javascript'}});
                reload();

                // Submitting before solving tells to solve
                signup({email: 'robot@example.com', name: 'Robot', password: 'Passw0rd'});
                cy.get('#captcha-incomplete').should('be.visible').and('have.text', 'Please complete the CAPTCHA challenge.');
                cy.get('@signup.all').should('have.length', 0);

                // Solve and submit again. The backend requires no CAPTCHA, which it ignores
                cy.get('#fake-turnstile').click();
                cy.get('#captcha-incomplete').should('not.exist');
                cy.get('@submit').click();
                cy.wait('@signup').then(({request, response}) => {
                    expect(request.headers['x-comentario-captcha']).eq('pass;action=signup');
                    expect(response.statusCode).eq(200);
                });
                cy.isAt(PATHS.auth.login);
            });
        });

        it('allows user to sign up without confirmation', () => {
            // Deactivate email confirmation (on by default)
            cy.backendUpdateDynConfig({[InstanceConfigKey.authSignupConfirmUser]: false});

            // Sign up
            const user = {email: 'test@example', name: 'Imp', password: 'Passw0rd'};
            signup(user);

            // We're at the login page
            cy.isAt(PATHS.auth.login);
            cy.login(user, {goTo: false});
        });

        it('allows user to sign up with a custom language', () => {
            // Deactivate email confirmation (on by default)
            cy.backendUpdateDynConfig({[InstanceConfigKey.authSignupConfirmUser]: false});

            // Modify the language header in the outgoing request
            cy.intercept(
                {method: 'POST', url: 'api/auth/profile'},
                req => req.headers['accept-language'] = 'nl-BE;q=0.9,nl;q=0.8,en-GB;q=0.7,en;q=0.6');

            // Sign up
            const user = {email: 'boo@example.test', name: 'Boo', password: 'Passw0rd'};
            signup(user);
            cy.isAt(PATHS.auth.login);

            // Login and navigate to profile to check the language
            cy.loginViaApi(user, PATHS.manage.account.profile);
            cy.get('app-profile #lang').should('have.value', 'nl-BE');
        });
    });
});
