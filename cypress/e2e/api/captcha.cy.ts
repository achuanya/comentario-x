// noinspection BadExpressionStatementJS

import { DomainConfigKey, DOMAINS, TEST_PATHS, USERS } from '../../support/cy-utils';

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

/** Sign a new commenter up with the given CAPTCHA solution. */
const signup = (captcha?: string, email = 'robot@example.com') =>
    embedRequest('POST', 'auth/signup', {
        captcha,
        body: {domainId: DOMAIN_ID, email, name: 'Robot', password: 'Passw0rd!', url: `${ORIGIN}/`},
    });

/** Expect the given response to be a CAPTCHA error with the given ID. */
const expectCaptchaError = (r: Cypress.Response<any>, id: 'captcha-required' | 'captcha-failed') => {
    expect(r.status)      .eq(403);
    expect(r.body.id)     .eq(id);
    expect(r.body.details).eq('pow');
};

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

            it('uses the configured difficulty', () => {
                cy.backendUpdateCaptchaConfig({maxNumber: 42});
                challenge('signup').its('body.maxNumber').should('eq', 42);
            });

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

        it('stops requiring a solution once the extension is disabled', () => {
            cy.backendUpdateDomainExtensions(DOMAIN_ID, []);
            pageInfo().its('captcha').should('be.undefined');
            commentNew().its('status').should('eq', 200);
        });
    });
});
