import { DOMAINS, InstanceConfigKey, PATHS, USERS } from '../../../support/cy-utils';

context('Forgot password', () => {

    beforeEach(() => {
        cy.backendReset();
        cy.visit(PATHS.auth.forgotPassword);
        cy.isAt(PATHS.auth.forgotPassword);
        cy.hasTitle('Forgot password');

        // Aliases
        cy.get('#forgotPasswordForm').as('form');
        cy.get('#email')             .as('email');
        cy.get('button[type=submit]').as('submit');
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(PATHS.auth.forgotPassword));

    it('redirects authenticated user to Dashboard', () => {
        cy.loginViaApi(USERS.commenterOne, PATHS.auth.forgotPassword);
        cy.isAt(PATHS.manage.dashboard);
    });

    it('has all necessary controls', () => {
        // Check page content
        cy.get('h1').should('have.text', 'Forgot your password?');
        cy.contains('p', 'Please enter your email in the form below, and we\'ll send you a reset link.');

        // Check form content
        cy.get('@form').contains('label', 'Your email');
        cy.get('@email') .should('be.visible').should('be.enabled').should('have.value', '');
        cy.get('@submit').should('be.visible').should('be.enabled').should('have.text',  'Send me a link!');
    });

    it('validates input', () => {
        // Click on the submit button and get error feedback for each field
        cy.get('@submit').click();
        cy.isAt(PATHS.auth.forgotPassword);

        // Email
        cy.get('@email').verifyEmailInputValidation();
    });

    context('when requested from a website', () => {

        const generic = {from: 'noreply@localhost', subject: 'Reset Your Password'};
        [
            {
                name:   'names the website the user has joined',
                domain: DOMAINS.localhost.id,
                want:   {
                    from:    '"localhost:8000" <noreply@localhost>',
                    subject: 'Reset your password to comment on localhost:8000',
                    inBody:  [
                        'You&#39;ve received this email because you (or someone else) requested a password reset on localhost:8000.',
                        'You recently requested to reset the password you use to comment on localhost:8000, which uses Comentario for its comments.',
                        'Your account also works on other websites that use this Comentario service.',
                    ],
                },
            },
            {name: 'is generic for a website the user hasn\'t joined', domain: DOMAINS.office.id,                      want: generic},
            {name: 'is generic for an unknown domain',                 domain: '11111111-2222-3333-4444-555555555555', want: generic},
            {name: 'is generic for an invalid domain ID',              domain: 'bad',                                  want: generic},
        ]
            .forEach(({name, domain, want}) =>
                it(name, () => {
                    cy.visit(`${PATHS.auth.forgotPassword}?domain=${domain}`);
                    cy.get('#email').setValue(USERS.commenterTwo.email).type('{enter}');
                    cy.isAt(PATHS.home);
                    cy.dismissNotice('pwd-reset-email-sent');
                    cy.backendHasEmails({to: USERS.commenterTwo.email, ...want});
                }));
    });

    it('allows existing user to reset password', () => {
        cy.get('@email').setValue(USERS.commenterOne.email);
        cy.get('@submit').click();

        // We're back home and there's a success notice
        cy.isAt(PATHS.home);
        cy.dismissNotice('pwd-reset-email-sent');

        // Fetch the sent email: there must be exactly one
        cy.backendHasEmails({
            to: USERS.commenterOne.email,
            from: 'noreply@localhost',
            subject: 'Reset Your Password',
            inBody: [
                'You&#39;ve received this email because you (or someone else) requested a password reset in our service.',
                'You recently initiated the procedure to reset your Comentario account password.',
            ],
        })
            .its(0).then(m => {
                // Extract a password reset link from the body
                const matches = m.body.match(/http:\/\/localhost:8080\/en\/\?passwordResetToken=[^"]+/g);
                expect(matches).length(1);

                // Click the link
                cy.visit(matches[0]);
            });

        // We're at the password reset page
        cy.isAt(PATHS.auth.resetPassword);
        cy.hasTitle('Reset password');

        // Validate its elements
        cy.get('h1').should('have.text', 'Reset password');
        cy.get('#resetPasswordForm') .as('rpForm')    .contains('label', 'New password');
        cy.get('#newPassword')       .as('rpPassword').should('be.visible').and('be.enabled').and('have.value', '');
        cy.get('button[type=submit]').as('rpSubmit')  .should('be.visible').and('be.enabled').and('have.text',  'Change password');

        // Click on the submit button and get error feedback for each field
        cy.get('@rpSubmit').click();
        cy.isAt(PATHS.auth.resetPassword);

        // Validate the password input
        cy.get('@rpPassword').verifyPasswordInputValidation({required: true, strong: true});

        // Submit new password
        cy.get('@rpPassword').setValue('NewPassword456').type('{enter}');

        // We're at the login page. Verify we can login with the new password
        cy.login(USERS.commenterOne.withPassword('NewPassword456'), {goTo: false});
    });

    it('ignores nonexistent user', () => {
        cy.get('@email').setValue('pretty@random');
        cy.get('@submit').click();

        // We're still back home and there's a success notice
        cy.isAt(PATHS.home);
        cy.dismissNotice('pwd-reset-email-sent');

        // But there's no email
        cy.backendHasNoEmail();
    });

    it('solves a CAPTCHA when required', () => {
        // Require a proof-of-work CAPTCHA, with no shortcut, and reload the page to pick up the config
        cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});
        cy.backendUpdateCaptchaConfig({passToken: ''});
        cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
        cy.intercept('POST', '/api/auth/password-reset').as('pwdReset');
        cy.reload();

        // Proof of work shows nothing on the page
        cy.get('app-captcha').should('be.empty');

        // Submit the form
        cy.get('#email').setValue(USERS.commenterOne.email);
        cy.get('button[type=submit]').click();
        cy.wait('@challenge').its('request.url').should('contain', 'action=passwordReset');
        cy.wait('@pwdReset').then(({request, response}) => {
            expect(JSON.parse(atob(request.headers['x-comentario-captcha'] as string))).to.have.keys('algorithm', 'challenge', 'number', 'salt', 'signature');
            expect(response.statusCode).eq(204);
        });
        cy.isAt(PATHS.home);
        cy.dismissNotice('pwd-reset-email-sent');
    });

    it('solves a CAPTCHA the server unexpectedly asks for, without reporting it', () => {
        // The page has loaded without a CAPTCHA, which gets turned on behind its back
        cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'});
        cy.backendUpdateCaptchaConfig({passToken: ''});
        cy.intercept('GET', '/api/auth/captcha/challenge*').as('challenge');
        // Hold up the retry, as its success leaves the page, taking any error notice along
        let retried = false;
        let calls = 0;
        cy.intercept('POST', '/api/auth/password-reset', req => {
            if (++calls > 1) {
                retried = true;
                req.on('response', res => { res.setDelay(2000); });
            }
        }).as('pwdReset');

        // Submit the form: the server's request for a solution goes unreported
        cy.get('#email').setValue(USERS.commenterOne.email);
        cy.get('button[type=submit]').click();
        cy.wait('@pwdReset').its('response.body.id').should('eq', 'captcha-required');
        cy.wait('@challenge').its('request.url').should('contain', 'action=passwordReset');
        // By the time the retry is sent, the error has been through the error handling, and the retry's response is
        // held up, so the page is still there to show a notice
        cy.wrap(null).should(() => expect(retried).true);
        cy.document().then(doc => expect(Array.from(doc.querySelectorAll('app-notice .message-id'), el => el.textContent))
            .not.include('captcha-required'));
        cy.wait('@pwdReset').then(({request, response}) => {
            expect(request.headers['x-comentario-captcha']).not.to.be.undefined;
            expect(response.statusCode).eq(204);
        });
        cy.isAt(PATHS.home);
        cy.dismissNotice('pwd-reset-email-sent');
    });
});
