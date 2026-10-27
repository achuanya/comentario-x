import { DOMAINS, InstanceConfigKey, PATHS, USERS } from '../../../../../support/cy-utils';
import { WebhookManagerPage } from '../../../../../support/page-objects/webhook.pages';

context('Webhook Manager', () => {

    const domainId    = DOMAINS.localhost.id;
    const webhookPath = PATHS.manage.domains.id(domainId).webhooks;

    /** Verify the page is up, and that the webhook list is (not) empty. */
    const verifyPage = (hasItems: boolean) => WebhookManagerPage.verify(DOMAINS.localhost.host, hasItems);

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
        cy.hasTitle('Webhooks');
        verifyPage(false);

        // The list is empty, and adding is possible
        WebhookManagerPage.host().verifyListFooter(0, false);
        WebhookManagerPage.btnNew().should('not.have.class', 'disabled');

        // There's neither a "switched off" warning nor a "no slots left" notice
        WebhookManagerPage.disabledWarning().should('not.exist');
        WebhookManagerPage.fullNotice()     .should('not.exist');
    });

    it('shows registered webhooks', () => {
        cy.loginViaApi(USERS.ace, webhookPath);

        // Register three webhooks: a plain one, a disabled one, and one with a label
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/plain'});
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/off',     isEnabled: false});
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/labeled', name: 'My Integration'});
        cy.reload();
        verifyPage(true);

        // The list is ordered by URL
        WebhookManagerPage.host().verifyListFooter(3, false);
        WebhookManagerPage.list().texts('.domain-webhook-url')
            .should('arrayMatch', ['https://example.com/labeled', 'https://example.com/off', 'https://example.com/plain']);
        WebhookManagerPage.list().texts('.domain-webhook-name')  .should('arrayMatch', ['My Integration']);
        WebhookManagerPage.list().texts('.domain-webhook-events').should('arrayMatch', Array(3).fill('Comment is created'));

        // A never-delivered webhook is idle, a switched-off one reads "Off"
        WebhookManagerPage.list().texts('.webhook-health-status')
            .should('arrayMatch', ['No deliveries yet', 'Off', 'No deliveries yet']);
    });

    it('filters webhooks', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/alpha'});
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/beta', name: 'Gamma'});
        cy.reload();
        verifyPage(true);

        // Filter by a substring of the URL
        WebhookManagerPage.filterString().setValue('alpha');
        WebhookManagerPage.host().verifyListFooter(1, false);
        WebhookManagerPage.list().texts('.domain-webhook-url').should('arrayMatch', ['https://example.com/alpha']);

        // Filter by a substring of the label
        WebhookManagerPage.filterString().setValue('gam');
        WebhookManagerPage.host().verifyListFooter(1, false);
        WebhookManagerPage.list().texts('.domain-webhook-url').should('arrayMatch', ['https://example.com/beta']);

        // Filter matching nothing
        WebhookManagerPage.filterString().setValue('nothing here');
        WebhookManagerPage.host().verifyListFooter(0, false);

        // Clearing the filter brings everything back
        WebhookManagerPage.filterString().clear();
        WebhookManagerPage.host().verifyListFooter(2, false);
    });

    it('navigates to a webhook', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        cy.webhookCreateViaApi(domainId).then(({webhook}) => {
            cy.reload();
            verifyPage(true);
            WebhookManagerPage.listItems().first().click();
            cy.isAt(`${webhookPath}/${webhook.id}`);
        });
    });

    it('navigates to the new webhook page', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        verifyPage(false);
        WebhookManagerPage.btnNew().click();
        cy.isAt(`${webhookPath}/new`);
    });

    it('refuses to add a webhook when the domain is full', () => {
        cy.loginViaApi(USERS.ace, webhookPath);

        // Lower the limit to two, then use both slots up
        cy.backendUpdateWebhookConfig({maxPerDomain: 2});
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/one'});
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/two'});
        cy.reload();
        verifyPage(true);

        WebhookManagerPage.btnNew().should('have.class', 'disabled');
        WebhookManagerPage.fullNotice().should('be.visible')
            .and('contain.text', 'This domain has reached the maximum of 2 webhooks.');
    });

    it('warns when webhooks are switched off', () => {
        cy.loginViaApi(USERS.ace, webhookPath);
        cy.webhookCreateViaApi(domainId);

        // Switch the feature off instance-wide and reload to pick the new config up
        cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
        cy.reload();
        verifyPage(true);

        // The existing webhook stays visible, but nothing new can be registered
        WebhookManagerPage.host().verifyListFooter(1, false);
        WebhookManagerPage.disabledWarning().should('be.visible')
            .and('contain.text', 'Outbound webhooks are switched off on this instance.');
        WebhookManagerPage.btnNew().should('have.class', 'disabled');
    });
});
