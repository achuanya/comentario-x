// noinspection BadExpressionStatementJS

import { DomainConfigKey, DOMAINS, InstanceConfigKey, TEST_PATHS, USERS } from '../../support/cy-utils';

/** ID of the domain the tests run against. */
const DOMAIN_ID = DOMAINS.localhost.id;

/** Origin the localhost domain accepts. */
const ORIGIN = `http://${DOMAINS.localhost.host}`;

/** Request an embed endpoint, with the given CAPTCHA solution, if any. */
const embedRequest = (method: string, path: string, options?: {body?: any; captcha?: string; token?: string}) =>
    cy.request({
        method,
        url:              `/api/embed/${path}`,
        body:             options?.body,
        failOnStatusCode: false,
        headers: {
            origin: ORIGIN,
            ...(options?.captcha ? {'X-Comentario-Captcha': options.captcha} : undefined),
            ...(options?.token   ? {'X-User-Session':       options.token}   : undefined),
        },
    });

/** Request a challenge for the given action. */
const challenge = (action: string, domainId = DOMAIN_ID) =>
    embedRequest('GET', `captcha/challenge?domain=${domainId}&action=${action}`);

/** Find the number from 0 to max for which the hex-encoded SHA-256 of salt followed by the number equals challenge. */
const findNumber = async (challenge: string, salt: string, max: number): Promise<number> => {
    for (let n = 0; n <= max; n++) {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + n));
        if (Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('') === challenge) {
            return n;
        }
    }
    return -1;
};

/** Obtain and solve a challenge for the given action, returning the encoded solution. */
const solve = (action: string) =>
    challenge(action).then(r => {
        expect(r.status).eq(200);
        const {algorithm, challenge, salt, signature, maxNumber} = r.body;
        return cy.wrap(findNumber(challenge, salt, maxNumber)).then(number => {
            expect(number).gte(0);
            return btoa(JSON.stringify({algorithm, challenge, number, salt, signature}));
        });
    });

/** Submit an unregistered comment with the given CAPTCHA solution and author name. */
const commentNew = (captcha?: string, authorName?: string) =>
    embedRequest('PUT', 'comments', {
        captcha,
        body: {domainId: DOMAIN_ID, path: TEST_PATHS.comments, unregistered: true, markdown: 'Beep boop', authorName},
    });

/** Log a commenter in with the given password and CAPTCHA solution. */
const login = (password: string, captcha?: string, email = USERS.commenterOne.email) =>
    embedRequest('POST', 'auth/login', {captcha, body: {domainId: DOMAIN_ID, email, password}});

/** Fail to log the given commenter in the given number of times. */
const failLogins = (times: number, email = USERS.commenterOne.email) =>
    Cypress._.times(times, () => login('wrong', undefined, email).its('status').should('eq', 401));

/** Sign a new commenter up with the given CAPTCHA solution. */
const signup = (captcha?: string, email = 'robot@example.com') =>
    embedRequest('POST', 'auth/signup', {
        captcha,
        body: {domainId: DOMAIN_ID, email, name: 'Robot', password: 'Passw0rd!', url: `${ORIGIN}/`},
    });

/**
 * Expect the given response to be a CAPTCHA error with the given ID, for the given provider and its site key, if any.
 */
const expectCaptchaError = (r: Cypress.Response<any>, id: 'captcha-required' | 'captcha-failed', provider = 'pow', siteKey?: string) => {
    expect(r.status)                  .eq(403);
    expect(r.body.id)                 .eq(id);
    expect(JSON.parse(r.body.details)).deep.eq(siteKey ? {provider, siteKey} : {provider});
};

/** Expect the given response to say the CAPTCHA provider is unavailable. */
const expectCaptchaUnavailable = (r: Cypress.Response<any>) => {
    expect(r.status) .eq(503);
    expect(r.body.id).eq('captcha-unavailable');
};

/** Request an Administration UI endpoint, with the given CAPTCHA solution, if any. */
const adminRequest = (method: string, path: string, options?: {body?: any; captcha?: string}) =>
    cy.request({
        method,
        url:              `/api/${path}`,
        body:             options?.body,
        failOnStatusCode: false,
        headers:          options?.captcha ? {'X-Comentario-Captcha': options.captcha} : undefined,
    });

/** Request a challenge for the given action in the Administration UI. */
const adminChallenge = (action: string) => adminRequest('GET', `auth/captcha/challenge?action=${action}`);

/** Obtain and solve a challenge for the given action in the Administration UI, returning the encoded solution. */
const adminSolve = (action: string) =>
    adminChallenge(action).then(r => {
        expect(r.status).eq(200);
        const {algorithm, challenge, salt, signature, maxNumber} = r.body;
        return cy.wrap(findNumber(challenge, salt, maxNumber)).then(number => {
            expect(number).gte(0);
            return btoa(JSON.stringify({algorithm, challenge, number, salt, signature}));
        });
    });

/** Sign a new user up in the Administration UI with the given CAPTCHA solution. */
const adminSignup = (captcha?: string, email = 'robot@example.com') =>
    adminRequest('POST', 'auth/profile', {captcha, body: {email, name: 'Robot', password: 'Passw0rd!'}});

/** Request a password reset in the Administration UI with the given CAPTCHA solution. */
const adminPwdReset = (captcha?: string, email = USERS.commenterOne.email) =>
    adminRequest('POST', 'auth/password-reset', {captcha, body: {email}});

/** Log a user in to the Administration UI with the given password and CAPTCHA solution. */
const adminLogin = (password: string, captcha?: string, email = USERS.commenterOne.email) =>
    adminRequest('POST', 'auth/login', {captcha, body: {email, password}});

/** Fetch the CAPTCHA in effect on the Administration UI. */
const adminCaptcha = () => adminRequest('GET', 'config').its('body.staticConfig.captcha');

/** Fetch the page info of the Comments page. */
const pageInfo = () =>
    embedRequest('POST', 'comments', {body: {domainId: DOMAIN_ID, path: TEST_PATHS.comments}})
        .then(r => {
            expect(r.status).eq(200);
            return r.body.pageInfo;
        });

context('CAPTCHA', () => {

    beforeEach(cy.backendReset);

    context('when no CAPTCHA extension is enabled', () => {

        it('reports no CAPTCHA in page info', () =>
            pageInfo().its('captcha').should('be.undefined'));

        it('issues no challenge', () =>
            challenge('signup').then(r => {
                expect(r.status) .eq(403);
                expect(r.body.id).eq('feature-disabled');
            }));

        it('accepts an unregistered comment without a solution', () =>
            commentNew().its('status').should('eq', 200));

        it('accepts a signup without a solution', () =>
            signup().its('status').should('eq', 200));

        it('requires a proof-of-work solution for login once the account has had enough failed attempts', () => {
            failLogins(2);
            challenge('login').its('status').should('eq', 200);
            login(USERS.commenterOne.password).its('status').should('eq', 200);
            failLogins(3);
            login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
            solve('login').then(token => login(USERS.commenterOne.password, token).its('status').should('eq', 200));
        });
    });

    context('when proof of work is enabled', () => {

        beforeEach(() => cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'comentario.pow'}]));

        it('reports the protected actions in page info', () => {
            pageInfo().its('captcha').should('deep.eq', {provider: 'pow', actions: ['unregisteredComment', 'signup']});

            // Drop the actions one by one
            cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.captchaSignup]: false});
            pageInfo().its('captcha').should('deep.eq', {provider: 'pow', actions: ['unregisteredComment']});
            cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.captchaUnregistered]: false});
            pageInfo().its('captcha').should('be.undefined');
        });

        context('issuing a challenge', () => {

            it('returns a challenge in the ALTCHA format', () =>
                challenge('unregisteredComment').then(r => {
                    expect(r.status)        .eq(200);
                    expect(r.body.algorithm).eq('SHA-256');
                    expect(r.body.maxNumber).eq(1000);
                    expect(r.body.challenge).match(/^[0-9a-f]{64}$/);
                    expect(r.body.signature).match(/^[0-9a-f]{64}$/);
                    expect(r.body.salt)     .contains('action=unregisteredComment').and.contains(`d=${DOMAIN_ID}`);
                }));

            it('uses the e2e difficulty override', () => {
                cy.backendUpdateCaptchaConfig({maxNumber: 42});
                challenge('signup').its('body.maxNumber').should('eq', 42);
            });

            it('uses the difficulty configured for the domain', () => {
                cy.backendUpdateCaptchaConfig({maxNumber: 0});
                challenge('signup').its('body.maxNumber').should('eq', 100000);
                cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'comentario.pow', config: 'maxNumber=2000'}]);
                challenge('signup').its('body.maxNumber').should('eq', 2000);
            });

            it('issues a challenge for login', () =>
                challenge('login').its('body.salt').should('contain', 'action=login'));

            it('refuses an action that is not protected', () => {
                cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.captchaSignup]: false});
                challenge('signup').its('body.id').should('eq', 'feature-disabled');
            });

            it('refuses an unknown action', () =>
                challenge('vote').its('status').should('eq', 422));

            it('refuses an unknown domain', () =>
                challenge('signup', '00000000-0000-0000-0000-0000deadbeef').its('status').should('eq', 404));

            it('refuses a foreign origin', () =>
                cy.request({
                    url:              `/api/embed/captcha/challenge?domain=${DOMAIN_ID}&action=signup`,
                    headers:          {origin: 'https://evil.example.com'},
                    failOnStatusCode: false,
                })
                    .its('status').should('eq', 403));
        });

        context('submitting an unregistered comment', () => {

            it('requires a solution', () =>
                commentNew().then(r => expectCaptchaError(r, 'captcha-required')));

            it('accepts a solution once', () =>
                solve('unregisteredComment').then(token => {
                    commentNew(token).its('status').should('eq', 200);
                    commentNew(token).then(r => expectCaptchaError(r, 'captcha-failed'));
                }));

            it('refuses a solution for another action', () =>
                solve('signup').then(token => commentNew(token).then(r => expectCaptchaError(r, 'captcha-failed'))));

            it('refuses an overlong solution as a failed one, rather than as invalid input', () =>
                commentNew('x'.repeat(4097)).then(r => expectCaptchaError(r, 'captcha-failed')));

            it('refuses a tampered solution', () =>
                solve('unregisteredComment').then(token => {
                    const sol = JSON.parse(atob(token));
                    commentNew(btoa(JSON.stringify({...sol, number: sol.number + 1})))
                        .then(r => expectCaptchaError(r, 'captcha-failed'));
                }));

            it('refuses a solution whose salt is extended with digits of the number', () => {
                /** Solve challenges until one comes with a number of two or more digits, which can be split. */
                const solveSplittable = (): Cypress.Chainable<any> =>
                    solve('unregisteredComment').then(token => {
                        const sol = JSON.parse(atob(token));
                        return sol.number >= 10 ? cy.wrap(sol) : solveSplittable();
                    });

                // The spliced solution hashes to the same challenge, but would push the expiry out
                solveSplittable().then(sol => {
                    const digits = String(sol.number);
                    const spliced = {...sol, salt: sol.salt + digits.slice(0, -1), number: Number(digits.slice(-1))};
                    commentNew(btoa(JSON.stringify(spliced))).then(r => expectCaptchaError(r, 'captcha-failed'));
                });
            });

            it('doesn\'t spend a solution on a comment refused for another reason', () => {
                cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.unregisteredRequireName]: true});
                solve('unregisteredComment').then(token => {
                    commentNew(token).its('body.id').should('eq', 'missing-prop-value');
                    commentNew(token, 'Robocop').its('status').should('eq', 200);
                });
            });

            it('refuses garbage', () =>
                commentNew('garbage').then(r => expectCaptchaError(r, 'captcha-failed')));

            it('accepts the e2e pass token, unless switched off', () => {
                commentNew('pass').its('status').should('eq', 200);
                cy.backendUpdateCaptchaConfig({passToken: ''});
                commentNew('pass').then(r => expectCaptchaError(r, 'captcha-failed'));
            });

            it('requires no solution when switched off for the domain', () => {
                cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.captchaUnregistered]: false});
                commentNew().its('status').should('eq', 200);
            });

            it('requires no solution from an authenticated commenter', () =>
                embedRequest('POST', 'auth/login', {body: {email: USERS.commenterOne.email, password: USERS.commenterOne.password, domainId: DOMAIN_ID}})
                    .its('body.sessionToken')
                    .then(token =>
                        embedRequest('PUT', 'comments', {
                            token,
                            body: {domainId: DOMAIN_ID, path: TEST_PATHS.comments, markdown: 'Signed in'},
                        })
                            .its('status').should('eq', 200)));

            it('records a refused solution in the audit log', () => {
                commentNew('garbage').then(r => expectCaptchaError(r, 'captcha-failed'));
                cy.loginViaApi(USERS.root);
                cy.request({url: '/api/audit', qs: {action: 'captcha.failed'}}).then(r => {
                    const entries = r.body.entries;
                    expect(entries.length)          .gte(1);
                    expect(entries[0].action)       .eq('captcha.failed');
                    expect(entries[0].objectId)     .eq(DOMAIN_ID);
                    expect(entries[0].details.action).eq('unregisteredComment');
                });
            });
        });

        context('signing up', () => {

            it('requires a solution', () =>
                signup().then(r => expectCaptchaError(r, 'captcha-required')));

            it('requires a solution before telling the email is taken', () =>
                signup(undefined, USERS.commenterOne.email).then(r => expectCaptchaError(r, 'captcha-required')));

            it('accepts a solution', () =>
                solve('signup').then(token => signup(token).its('status').should('eq', 200)));

            it('requires no solution when switched off for the domain', () => {
                cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.captchaSignup]: false});
                signup().its('status').should('eq', 200);
            });
        });

        context('logging in', () => {

            it('requires no solution before the account has had enough failed attempts', () => {
                failLogins(2);
                login(USERS.commenterOne.password).its('status').should('eq', 200);
            });

            it('requires a solution once the account has had enough failed attempts', () => {
                failLogins(3);
                login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
                // Even with a wrong password, which doesn't count as another failed attempt
                login('wrong').then(r => expectCaptchaError(r, 'captcha-required'));
                login(USERS.commenterOne.password, 'garbage').then(r => expectCaptchaError(r, 'captcha-failed'));
                solve('signup').then(token => login(USERS.commenterOne.password, token).then(r => expectCaptchaError(r, 'captcha-failed')));
                solve('login').then(token => login(USERS.commenterOne.password, token).its('status').should('eq', 200));

                // A successful login resets the count
                login(USERS.commenterOne.password).its('status').should('eq', 200);
            });

            it('requires a solution for a wrong password, too', () => {
                failLogins(3);
                solve('login').then(token => login('wrong', token).its('body.id').should('eq', 'invalid-credentials'));
            });

            it('never requires a solution for an unknown email', () => {
                failLogins(5, 'nobody@example.com');
            });

            it('follows the configured number of failed attempts', () => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaLoginAfterFailures]: 1});
                failLogins(1);
                login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
            });

            it('requires no solution when switched off for the instance', () => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaLoginAfterFailures]: 0});
                failLogins(5);
                login(USERS.commenterOne.password).its('status').should('eq', 200);
                challenge('login').its('body.id').should('eq', 'feature-disabled');
            });

            it('requires a solution in the Administration UI, too, which has no provider', () => {
                failLogins(3);
                adminLogin(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
                adminSolve('login').then(token => adminLogin(USERS.commenterOne.password, token).its('status').should('eq', 200));
            });

            it('keeps requiring a solution once the extension is disabled', () => {
                failLogins(3);
                cy.backendUpdateDomainExtensions(DOMAIN_ID, []);
                login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
                solve('login').then(token => login(USERS.commenterOne.password, token).its('status').should('eq', 200));
            });

            it('isn\'t listed in page info', () => {
                cy.backendUpdateDomainConfig(DOMAIN_ID, {
                    [DomainConfigKey.captchaUnregistered]: false,
                    [DomainConfigKey.captchaSignup]:       false,
                });
                pageInfo().its('captcha').should('be.undefined');
            });

            it('records a refused solution in the audit log', () => {
                failLogins(3);
                login(USERS.commenterOne.password, 'garbage').then(r => expectCaptchaError(r, 'captcha-failed'));
                cy.loginViaApi(USERS.root);
                cy.request({url: '/api/audit', qs: {action: 'captcha.failed'}})
                    .its('body.entries.0.details.action').should('eq', 'login');
            });
        });

        it('stops requiring a solution once the extension is disabled', () => {
            cy.backendUpdateDomainExtensions(DOMAIN_ID, []);
            pageInfo().its('captcha').should('be.undefined');
            commentNew().its('status').should('eq', 200);
        });
    });
    context('when Turnstile is enabled with the domain\'s own key', () => {

        beforeEach(() => {
            cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'cloudflare.turnstile', config: 'siteKey=site-key\nsecret=secret-key'}]);
            // Let unregistered comments through, so that holding them for moderation shows
            cy.backendPatchDomain(DOMAIN_ID, {modAnonymous: false});
        });

        it('reports the provider and the site key in page info', () =>
            pageInfo().its('captcha').should('deep.eq', {provider: 'turnstile', siteKey: 'site-key', actions: ['unregisteredComment', 'signup']}));

        it('issues no proof-of-work challenge', () =>
            challenge('signup').its('body.id').should('eq', 'feature-disabled'));

        it('requires a solution, naming the provider and the site key', () =>
            commentNew().then(r => expectCaptchaError(r, 'captcha-required', 'turnstile', 'site-key')));

        it('requires a solution for login after failed attempts, naming the provider and the site key', () => {
            failLogins(3);
            login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required', 'turnstile', 'site-key'));
            login(USERS.commenterOne.password, 'pass;action=signup').then(r => expectCaptchaError(r, 'captcha-failed', 'turnstile', 'site-key'));
            login(USERS.commenterOne.password, 'pass;action=login').its('status').should('eq', 200);
        });

        it('lets a login through when the provider is down or the secret is wrong', () => {
            failLogins(3);
            login(USERS.commenterOne.password, 'down').its('status').should('eq', 200);
            failLogins(3);
            login(USERS.commenterOne.password, 'badsecret').its('status').should('eq', 200);
            // A missing solution is still asked for, and a wrong password still refused
            failLogins(3);
            login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required', 'turnstile', 'site-key'));
            login('wrong', 'down').its('body.id').should('eq', 'invalid-credentials');
        });

        it('accepts a solution for the action, without holding the comment', () =>
            commentNew('pass;action=unregisteredComment').then(r => {
                expect(r.status)               .eq(200);
                expect(r.body.comment.isPending).eq(false);
            }));

        it('refuses a solution for another action', () =>
            commentNew('pass;action=signup').then(r => expectCaptchaError(r, 'captcha-failed', 'turnstile', 'site-key')));

        it('refuses a solution from another host', () =>
            commentNew('pass;action=unregisteredComment;hostname=evil.example.com')
                .then(r => expectCaptchaError(r, 'captcha-failed', 'turnstile', 'site-key')));

        it('accepts a solution from another allowed origin', () => {
            cy.backendUpdateDomainConfig(DOMAIN_ID, {[DomainConfigKey.embedOriginsAllowed]: '$, blog.example.com:8443'});
            commentNew('pass;action=unregisteredComment;hostname=blog.example.com').its('status').should('eq', 200);
            commentNew('pass;action=unregisteredComment;hostname=evil.example.com')
                .then(r => expectCaptchaError(r, 'captcha-failed', 'turnstile', 'site-key'));
        });

        it('refuses a rejected solution and records it', () => {
            commentNew('fail').then(r => expectCaptchaError(r, 'captcha-failed', 'turnstile', 'site-key'));
            cy.loginViaApi(USERS.root);
            cy.request({url: '/api/audit', qs: {action: 'captcha.failed'}})
                .its('body.entries.0.details.reason').should('contain', 'invalid-input-response');
        });

        it('holds an unregistered comment for moderation when the provider is down', () =>
            commentNew('down').then(r => {
                expect(r.status)               .eq(200);
                expect(r.body.comment.isPending).eq(true);
            }));

        it('refuses a signup when the provider is down or the secret is wrong', () => {
            signup('down').then(expectCaptchaUnavailable);
            signup('badsecret').then(expectCaptchaUnavailable);
            signup('pass;action=signup').its('status').should('eq', 200);
        });
    });

    context('when Turnstile is enabled with no key available', () => {

        beforeEach(() => {
            // The extension relies on the instance's key, which the e2e secrets don't have
            cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'cloudflare.turnstile'}]);
            // Let unregistered comments through, so that holding them for moderation shows
            cy.backendPatchDomain(DOMAIN_ID, {modAnonymous: false});
        });

        it('isn\'t listed in page info', () =>
            pageInfo().its('captcha').should('be.undefined'));

        it('holds an unregistered comment without a solution for moderation', () =>
            commentNew().then(r => {
                expect(r.status)               .eq(200);
                expect(r.body.comment.isPending).eq(true);
            }));

        it('refuses a signup without asking for a solution', () =>
            signup().then(expectCaptchaUnavailable));

        it('falls back to proof of work for login after failed attempts', () => {
            failLogins(3);
            login(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
        });
    });

    context('when reCAPTCHA v3 is enabled', () => {

        const enable = (config: string) =>
            cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'google.recaptcha3', config: `siteKey=site-key\nsecret=secret-key\n${config}`}]);

        it('refuses a score below the default minimum', () => {
            enable('');
            signup('pass;action=signup;score=0.4').then(r => expectCaptchaError(r, 'captcha-failed', 'recaptcha3', 'site-key'));
            signup('pass;action=signup;score=0.5').its('status').should('eq', 200);
        });

        it('applies the configured minimum score', () => {
            enable('minScore=0.3');
            signup('pass;action=signup;score=0.4').its('status').should('eq', 200);
        });
    });

    context('when reCAPTCHA v2 is enabled', () => {

        beforeEach(() =>
            cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'google.recaptcha2', config: 'siteKey=site-key\nsecret=secret-key'}]));

        it('accepts a solution regardless of the action', () => {
            signup('pass').its('status').should('eq', 200);
            signup('pass;action=login', 'two@example.com').its('status').should('eq', 200);
        });

        it('refuses a rejected solution', () =>
            signup('fail').then(r => expectCaptchaError(r, 'captcha-failed', 'recaptcha2', 'site-key')));

        it('refuses a solution from another host', () =>
            signup('pass;hostname=evil.example.com').then(r => expectCaptchaError(r, 'captcha-failed', 'recaptcha2', 'site-key')));
    });

    context('when hCaptcha is enabled', () => {

        beforeEach(() =>
            cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'hcaptcha', config: 'siteKey=site-key\nsecret=secret-key'}]));

        it('accepts a solution without an action', () =>
            signup('pass').its('status').should('eq', 200));

        it('refuses a solution from another host', () =>
            signup('pass;hostname=evil.example.com').then(r => expectCaptchaError(r, 'captcha-failed', 'hcaptcha', 'site-key')));
    });

    context('saving domain extensions', () => {

        /** Replace the localhost domain's extensions as its owner, returning the response. */
        const saveExtensions = (extensions: {id: string; config?: string}[]) =>
            cy.request({url: `/api/domains/${DOMAIN_ID}`, failOnStatusCode: false}).then(r => {
                // Drop the read-only properties, which can't be sent back
                const domain = {...r.body.domain};
                ['id', 'createdTime', 'isReadonly', 'ssoSecretConfigured', 'countComments', 'countViews', 'rootUrl']
                    .forEach(k => delete domain[k]);
                return cy.request({
                    method:           'PUT',
                    url:              `/api/domains/${DOMAIN_ID}`,
                    failOnStatusCode: false,
                    body:             {
                        domain,
                        configuration:   r.body.configuration.map(({key, value}: any) => ({key, value})),
                        federatedIdpIds: r.body.federatedIdpIds ?? [],
                        extensions,
                    },
                });
            });

        beforeEach(() => cy.loginViaApi(USERS.ace));

        it('requires the domain\'s own key without an instance-level one', () => {
            saveExtensions([{id: 'cloudflare.turnstile', config: '#siteKey=...\n#secret=...'}]).then(r => {
                expect(r.status)      .eq(400);
                expect(r.body.details).contains('siteKey, secret: must be set');
            });
            saveExtensions([{id: 'cloudflare.turnstile', config: 'siteKey=a'}]).then(r => {
                expect(r.status)      .eq(400);
                expect(r.body.details).contains('secret: must be set together with siteKey');
            });
            saveExtensions([{id: 'cloudflare.turnstile', config: 'siteKey=a\nsecret=b'}]).its('status').should('eq', 200);
        });

        it('refuses two CAPTCHA extensions', () =>
            saveExtensions([{id: 'comentario.pow'}, {id: 'hcaptcha', config: 'siteKey=a\nsecret=b'}])
                .its('status').should('eq', 400));
    });

    context('in the Administration UI', () => {

        it('requires nothing by default', () => {
            adminCaptcha().should('be.undefined');
            adminChallenge('signup').its('body.id').should('eq', 'feature-disabled');
            adminSignup().its('status').should('eq', 200);
            adminPwdReset().its('status').should('eq', 204);
        });

        it('requires proof of work for login after failed attempts by default', () => {
            Cypress._.times(3, () => adminLogin('wrong').its('status').should('eq', 401));
            adminLogin(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
            adminSolve('login').then(token => adminLogin(USERS.commenterOne.password, token).its('status').should('eq', 200));
        });

        context('with proof of work', () => {

            beforeEach(() => cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaProvider]: 'pow'}));

            it('reports the protected actions in the config', () => {
                adminCaptcha().should('deep.eq', {provider: 'pow', actions: ['signup', 'passwordReset']});
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaSignup]: false});
                adminCaptcha().should('deep.eq', {provider: 'pow', actions: ['passwordReset']});
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaPasswordReset]: false});
                adminCaptcha().should('be.undefined');
            });

            it('issues a challenge not bound to a domain', () =>
                adminChallenge('passwordReset').then(r => {
                    expect(r.status)   .eq(200);
                    expect(r.body.salt).contains('action=passwordReset').and.contains('d=&');
                }));

            it('protects signing up', () => {
                adminSignup().then(r => expectCaptchaError(r, 'captcha-required'));
                adminSignup(undefined, USERS.ace.email).then(r => expectCaptchaError(r, 'captcha-required'));
                adminSolve('signup').then(token => {
                    adminSignup(token).its('status').should('eq', 200);
                    adminSignup(token, 'robot2@example.com').then(r => expectCaptchaError(r, 'captcha-failed'));
                });
            });

            it('protects password reset requests', () => {
                adminPwdReset().then(r => expectCaptchaError(r, 'captcha-required'));
                adminSolve('passwordReset').then(token => adminPwdReset(token).its('status').should('eq', 204));
            });

            it('refuses a solution issued for a domain', () => {
                cy.backendUpdateDomainExtensions(DOMAIN_ID, [{id: 'comentario.pow'}]);
                solve('signup').then(token => adminSignup(token).then(r => expectCaptchaError(r, 'captcha-failed')));
            });

            it('refuses a solution for another action', () =>
                adminSolve('passwordReset').then(token => adminSignup(token).then(r => expectCaptchaError(r, 'captcha-failed'))));

            it('protects logging in after failed attempts', () => {
                Cypress._.times(3, () => adminLogin('wrong').its('status').should('eq', 401));
                adminLogin(USERS.commenterOne.password).then(r => expectCaptchaError(r, 'captcha-required'));
                adminSolve('login').then(token => {
                    expect(token).not.empty;
                    adminLogin(USERS.commenterOne.password, token).its('status').should('eq', 200);
                });
            });

            it('follows the configured number of failed attempts for login', () => {
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaLoginAfterFailures]: 0});
                Cypress._.times(4, () => adminLogin('wrong').its('status').should('eq', 401));
                adminLogin(USERS.commenterOne.password).its('status').should('eq', 200);
            });

            it('doesn\'t list login in the config', () => {
                cy.backendUpdateDynConfig({
                    [InstanceConfigKey.authCaptchaSignup]:        false,
                    [InstanceConfigKey.authCaptchaPasswordReset]: false,
                });
                adminCaptcha().should('be.undefined');
            });

            it('uses the configured difficulty', () => {
                cy.backendUpdateCaptchaConfig({maxNumber: 0});
                adminChallenge('signup').its('body.maxNumber').should('eq', 100000);
                cy.backendUpdateDynConfig({[InstanceConfigKey.authCaptchaPowMaxNumber]: 5000});
                adminChallenge('signup').its('body.maxNumber').should('eq', 5000);
            });

            it('records a refused login solution under the user', () => {
                Cypress._.times(3, () => adminLogin('wrong').its('status').should('eq', 401));
                adminLogin(USERS.commenterOne.password, 'garbage').then(r => expectCaptchaError(r, 'captcha-failed'));
                cy.loginViaApi(USERS.root);
                cy.request({url: '/api/audit', qs: {action: 'captcha.failed'}}).then(r => {
                    expect(r.body.entries[0].objectId)      .eq(USERS.commenterOne.id);
                    expect(r.body.entries[0].details.action).eq('login');
                });
            });

            it('records a refused solution under the email', () => {
                adminSignup('garbage', 'bot@example.com').then(r => expectCaptchaError(r, 'captcha-failed'));
                cy.loginViaApi(USERS.root);
                cy.request({url: '/api/audit', qs: {action: 'captcha.failed'}}).then(r => {
                    expect(r.body.entries[0].objectType)    .eq('user');
                    expect(r.body.entries[0].objectName)    .eq('bot@example.com');
                    expect(r.body.entries[0].details.action).eq('signup');
                });
            });
        });

        context('choosing the provider', () => {

            /** Update the provider as the superuser, returning the response. */
            const setProvider = (provider: string) =>
                cy.request({
                    method:           'PATCH',
                    url:              '/api/config',
                    body:             [{key: InstanceConfigKey.authCaptchaProvider, value: provider}],
                    failOnStatusCode: false,
                });

            beforeEach(() => cy.loginViaApi(USERS.root));

            it('offers the providers as options', () =>
                adminRequest('GET', 'config').its('body.dynamicConfig').then((items: any[]) =>
                    expect(items.find(i => i.key === InstanceConfigKey.authCaptchaProvider).options)
                        .deep.eq(['none', 'pow', 'turnstile', 'hcaptcha', 'recaptcha2', 'recaptcha3'])));

            it('accepts an available provider', () => {
                setProvider('pow').its('status').should('eq', 204);
                setProvider('none').its('status').should('eq', 204);
            });

            it('refuses a provider without an instance-level key', () =>
                setProvider('turnstile').then(r => {
                    expect(r.status)      .eq(400);
                    expect(r.body.details).contains('no site key and secret');
                }));

            it('refuses an unknown provider', () =>
                setProvider('acme').its('status').should('eq', 400));
        });
    });
});
