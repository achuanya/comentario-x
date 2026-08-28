import { DOMAINS, InstanceConfigKey, PATHS, USERS } from '../../../../../support/cy-utils';

context('Webhook Manager', () => {

    const domainId    = DOMAINS.localhost.id;
    const webhookPath = PATHS.manage.domains.id(domainId).webhooks;

    /** URL of the backend's webhook sink, which stands in for the third-party server a webhook would point at. */
    const sinkUrl = `${Cypress.config('baseUrl')}/api/e2e/webhook-sink`;

    /** Register a webhook on the localhost domain via the API. The user must be logged in and own the domain. */
    const webhookCreate = (props?: any) =>
        cy.request('POST', `/api/domain-webhooks?domain=${domainId}`, {url: sinkUrl, isEnabled: true, events: ['comment.created'], ...props})
            .then(r => {
                expect(r.status).eq(200);
                return r.body;
            });

    const makeAliases = (hasItems: boolean) => {
        cy.get('app-domain-webhook-manager').as('webhookManager');

        // Check heading
        cy.get('@webhookManager').find('h1').should('have.text', 'Webhooks').and('be.visible');
        cy.get('@webhookManager').find('header app-domain-badge').should('have.text', DOMAINS.localhost.host);

        // Toolbar
        cy.get('@webhookManager').find('#btn-new-webhook').as('btnNew')      .should('be.visible');
        cy.get('@webhookManager').find('#filterPattern') .as('filterString').should('have.value', '');

        // List
        cy.get('@webhookManager').find('#domain-webhook-list').as('webhookList')
            .find('.list-group-item').should(hasItems ? 'have.length.above' : 'have.length', 0);
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        [
            {name: 'superuser',  user: USERS.root,           dest: 'back'},
            {name: 'owner',      user: USERS.ace,            dest: 'back'},
            {name: 'moderator',  user: USERS.king,           dest: 'to Domain Manager', redir: PATHS.manage.domains},
            {name: 'commenter',  user: USERS.commenterTwo,   dest: 'to Domain Manager', redir: PATHS.manage.domains},
            {name: 'readonly',   user: USERS.commenterThree, dest: 'to Domain Manager', redir: PATHS.manage.domains},
            {name: 'non-domain', user: USERS.commenterOne,   dest: 'to Domain Manager', redir: PATHS.manage.domains},
        ]
            .forEach(test =>
                it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                    cy.verifyRedirectsAfterLogin(webhookPath, test.user, test.redir)));
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(webhookPath, USERS.ace));

    it('shows no webhooks initially', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        makeAliases(false);

        // The list is empty, and adding is possible
        cy.get('@webhookManager').verifyListFooter(0, false);
        cy.get('@btnNew').should('not.have.class', 'disabled');

        // There's neither a "switched off" warning nor a "no slots left" notice
        cy.get('@webhookManager').find('#webhooks-disabled-warning').should('not.exist');
        cy.get('@webhookManager').find('#webhooks-full-notice')     .should('not.exist');
    });

    it('shows registered webhooks', () => {
        cy.loginViaApi(USERS.ace, webhookPath);

        // Register three webhooks: a plain one, a disabled one, and one with a label
        webhookCreate({url: 'https://example.com/plain'});
        webhookCreate({url: 'https://example.com/off',     isEnabled: false});
        webhookCreate({url: 'https://example.com/labeled', name: 'My Integration'});
        cy.reload();
        makeAliases(true);

        // The list is ordered by URL
        cy.get('@webhookManager').verifyListFooter(3, false);
        cy.get('@webhookList').texts('.domain-webhook-url')
            .should('arrayMatch', ['https://example.com/labeled', 'https://example.com/off', 'https://example.com/plain']);
        cy.get('@webhookList').texts('.domain-webhook-name')  .should('arrayMatch', ['My Integration']);
        cy.get('@webhookList').texts('.domain-webhook-events').should('arrayMatch', Array(3).fill('Comment is created'));

        // A never-delivered webhook is idle, a switched-off one reads "Off"
        cy.get('@webhookList').texts('.webhook-health-status')
            .should('arrayMatch', ['No deliveries yet', 'Off', 'No deliveries yet']);
    });

    it('filters webhooks', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        webhookCreate({url: 'https://example.com/alpha'});
        webhookCreate({url: 'https://example.com/beta', name: 'Gamma'});
        cy.reload();
        makeAliases(true);

        // Filter by a substring of the URL
        cy.get('@filterString').setValue('alpha');
        cy.get('@webhookManager').verifyListFooter(1, false);
        cy.get('@webhookList').texts('.domain-webhook-url').should('arrayMatch', ['https://example.com/alpha']);

        // Filter by a substring of the label
        cy.get('@filterString').setValue('gam');
        cy.get('@webhookManager').verifyListFooter(1, false);
        cy.get('@webhookList').texts('.domain-webhook-url').should('arrayMatch', ['https://example.com/beta']);

        // Filter matching nothing
        cy.get('@filterString').setValue('nothing here');
        cy.get('@webhookManager').verifyListFooter(0, false);

        // Clearing the filter brings everything back
        cy.get('@filterString').clear();
        cy.get('@webhookManager').verifyListFooter(2, false);
    });

    it('navigates to a webhook', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        webhookCreate().then((w: any) => {
            cy.reload();
            makeAliases(true);
            cy.get('@webhookList').find('.list-group-item').first().click();
            cy.isAt(`${webhookPath}/${w.webhook.id}`);
        });
    });

    it('navigates to the new webhook page', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        makeAliases(false);
        cy.get('@btnNew').click();
        cy.isAt(`${webhookPath}/new`);
    });

    it('refuses to add a webhook when the domain is full', () => {
        cy.loginViaApi(USERS.ace, webhookPath);

        // Lower the limit to two, then use both slots up
        cy.backendUpdateWebhookConfig({maxPerDomain: 2});
        webhookCreate({url: 'https://example.com/one'});
        webhookCreate({url: 'https://example.com/two'});
        cy.reload();
        makeAliases(true);

        cy.get('@btnNew').should('have.class', 'disabled');
        cy.get('@webhookManager').find('#webhooks-full-notice').should('be.visible')
            .and('contain.text', 'This domain has reached the maximum of 2 webhooks.');
    });

    it('warns when webhooks are switched off', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        webhookCreate();

        // Switch the feature off instance-wide and reload to pick the new config up
        cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
        cy.reload();
        makeAliases(true);

        // The existing webhook stays visible, but nothing new can be registered
        cy.get('@webhookManager').verifyListFooter(1, false);
        cy.get('@webhookManager').find('#webhooks-disabled-warning').should('be.visible')
            .and('contain.text', 'Outbound webhooks are switched off on this instance.');
        cy.get('@btnNew').should('have.class', 'disabled');
    });
});
