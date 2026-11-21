import { DOMAINS, USERS } from '../../support/cy-utils';

context('e2e console', () => {

    beforeEach(cy.backendReset);

    const getState = () => cy.request('/api/e2e/state').its('body');

    it('serves the console page', () => {
        cy.request({url: '/e2e', followRedirect: false}).then(r => {
            expect(r.status).eq(301);
            expect(r.redirectedToUrl).match(/\/e2e\/$/);
        });
        cy.request('/e2e/').then(r => {
            expect(r.status).eq(200);
            expect(r.headers['content-type']).contain('text/html');
            expect(r.body).contain('<title>Comentario e2e console</title>');
        });
    });

    it('renders the state and applies a change', () => {
        cy.visit('/e2e/');
        cy.get('#domain-select option').should('have.length.greaterThan', 10);
        cy.get('#user-select option').should('contain.text', USERS.root.email).and('not.contain.text', 'Anonymous');
        cy.get('#instance-cfg .cfg-row').should('have.length.greaterThan', 10);
        cy.get('#f-captcha input[name=maxNumber]').should('have.value', '1000').clear().type('42');
        cy.get('#f-captcha button[type=submit]').click();
        cy.get('.toast').should('contain.text', 'CAPTCHA settings updated');
        getState().its('captcha.maxNumber').should('eq', 42);
    });

    it('enables applying a config item reset to its default', () => {
        // Move the item off its default (false)
        const key = 'operation.newOwner.enabled';
        cy.backendUpdateDynConfig({[key]: true});
        cy.visit('/e2e/');
        cy.get(`#instance-cfg .cfg-row[data-key="${key}"]`).as('row');
        cy.get('#instance-cfg .sticky-bar button').as('apply').should('be.disabled');
        cy.get('@row').find('button').contains('default').click();
        cy.get('@row').find('input').should('not.be.checked');
        cy.get('@apply').should('be.enabled').click();
        cy.get('.toast').should('contain.text', 'Configuration updated');
        cy.request('/api/config').its('body.dynamicConfig')
            .then((items: {key: string; value: string}[]) => expect(items.find(i => i.key === key)?.value).eq('false'));
    });

    it('reports the e2e state', () =>
        getState().then(s => {
            expect(s.captcha)      .deep.eq({maxNumber: 1000, passToken: 'pass', verifyUrl: `${Cypress.config('baseUrl')}/api/e2e/captcha/siteverify`});
            expect(s.webhooks)     .deep.eq({maxPerMinute: 120, maxFailStreak: 20, maxFailDays: 7, maxPerDomain: 10, allowInsecure: true, allowPrivateTargets: true});
            expect(s.pageViewStats).deep.eq({enabled: true});
            expect(s.latestRelease.version).eq('v1.2.3');
            expect(s.domains).deep.include({id: DOMAINS.localhost.id, host: DOMAINS.localhost.host, name: DOMAINS.localhost.name});
            expect(s.users)  .deep.include({id: USERS.root.id, email: USERS.root.email, name: USERS.root.name, federatedIdP: '', superuser: true});
        }));

    it('reflects static overrides until reset', () => {
        cy.backendUpdateCaptchaConfig({maxNumber: 5, passToken: ''});
        cy.backendUpdateWebhookConfig({maxPerMinute: 3, allowInsecure: false});
        cy.backendUpdatePageViewStats(false);
        cy.backendUpdateLatestRelease('v9', 'v9.0.0', 'https://example.com/');
        getState().then(s => {
            expect(s.captcha.maxNumber)       .eq(5);
            expect(s.captcha.passToken)       .eq('');
            expect(s.webhooks.maxPerMinute)   .eq(3);
            expect(s.webhooks.allowInsecure)  .false;
            expect(s.webhooks.maxFailStreak)  .eq(20);
            expect(s.pageViewStats.enabled)   .false;
            expect(s.latestRelease)           .deep.eq({name: 'v9', version: 'v9.0.0', pageUrl: 'https://example.com/'});
        });

        cy.backendReset();
        getState().then(s => {
            expect(s.captcha.maxNumber)    .eq(1000);
            expect(s.webhooks.maxPerMinute).eq(120);
            expect(s.pageViewStats.enabled).true;
            expect(s.latestRelease.version).eq('v1.2.3');
        });
    });

    it('returns domain data', () => {
        cy.request('PUT', `/api/e2e/domains/${DOMAINS.localhost.id}/attrs`, {values: {foo: 'bar'}});
        cy.request(`/api/e2e/domains/${DOMAINS.localhost.id}`).its('body').then(b => {
            expect(b.domain.id)  .eq(DOMAINS.localhost.id);
            expect(b.domain.host).eq(DOMAINS.localhost.host);
            expect(b.configuration).to.be.an('array').and.not.empty;
            expect(b.federatedIdpIds).to.be.an('array');
            expect(b.extensions)     .to.be.an('array');
            expect(b.attributes)     .deep.eq({foo: 'bar'});
        });
    });

    it('returns user attributes', () => {
        cy.request('PUT', `/api/e2e/users/${USERS.ace.id}/attrs`, {values: {a: '1', b: '2'}});
        cy.request(`/api/e2e/users/${USERS.ace.id}/attrs`).its('body.values').should('deep.eq', {a: '1', b: '2'});
    });
});
