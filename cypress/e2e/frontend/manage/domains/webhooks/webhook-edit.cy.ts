import { DOMAINS, PATHS, USERS } from '../../../../../support/cy-utils';

context('Webhook Edit page', () => {

    const domainId     = DOMAINS.localhost.id;
    const webhooksPath = PATHS.manage.domains.id(domainId).webhooks;
    const newPath      = `${webhooksPath}/new`;

    /** Register a webhook on the localhost domain via the API. The user must be logged in and own the domain. */
    const webhookCreate = (props?: any) =>
        cy.request('POST', `/api/domain-webhooks?domain=${domainId}`, {url: 'https://example.com/hook', isEnabled: true, events: ['comment.created'], ...props})
            .then(r => {
                expect(r.status).eq(200);
                return r.body;
            });

    const makeAliases = () => {
        cy.get('app-domain-webhook-edit').as('webhookEdit');
        cy.get('@webhookEdit').find('#url')       .as('url');
        cy.get('@webhookEdit').find('#name')      .as('name');
        cy.get('@webhookEdit').find('#isEnabled') .as('isEnabled');
        cy.get('@webhookEdit').find('#webhook-events').as('events');
        cy.get('@webhookEdit').contains('button', 'Save').as('btnSave');

        // Wait for the event type registry to arrive: the form is rebuilt from it, which resets the inputs
        cy.get('@events').find('input[type=checkbox]').should('have.length', 1);
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        [
            {name: 'superuser',  user: USERS.root,         dest: 'back'},
            {name: 'owner',      user: USERS.ace,          dest: 'back'},
            {name: 'moderator',  user: USERS.king,         dest: 'to Domain Manager', redir: PATHS.manage.domains},
            {name: 'non-domain', user: USERS.commenterOne, dest: 'to Domain Manager', redir: PATHS.manage.domains},
        ]
            .forEach(test =>
                it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                    cy.verifyRedirectsAfterLogin(newPath, test.user, test.redir)));
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(newPath, USERS.ace));

    context('new webhook', () => {

        beforeEach(() => {
            cy.loginViaApi(USERS.ace, newPath);
            makeAliases();
        });

        it('shows an empty form', () => {
            cy.get('@webhookEdit').find('h1').should('have.text', 'New webhook').and('be.visible');
            cy.get('@url')      .should('have.value', '');
            cy.get('@name')     .should('have.value', '');
            cy.get('@isEnabled').should('be.checked');

            // Only subscribable event types are offered, and none is preselected
            cy.get('@events').find('input[type=checkbox]').should('have.length', 1).and('not.be.checked');
            cy.get('@events').texts('label').should('arrayMatch', ['Comment is created comment.created']);
        });

        it('validates the target URL', () => {
            // Insecure URLs are allowed in the e2e configuration
            cy.get('@url').focus().blur().verifyUrlInputValidation(true, false);
        });

        it('refuses to save without an event', () => {
            cy.get('@url').setValue('https://example.com/hook');
            cy.get('@btnSave').click();

            // We're still on the same page, and the event selection is flagged
            cy.isAt(newPath);
            cy.get('@events').should('contain.text', 'Please select at least one event.');
        });

        it('creates a webhook and discloses its secret once', () => {
            cy.get('@url') .setValue('https://example.com/my-hook');
            cy.get('@name').setValue('My Integration');
            cy.get('@events').find('input[type=checkbox]').first().click();
            cy.get('@btnSave').click();

            // We land on the properties page of the new webhook
            cy.isAt(new RegExp(`^${webhooksPath}/[-a-f\\d]{36}$`));
            cy.toastCheckAndClose('data-saved');

            // The generated secret is shown exactly once, with a warning saying so
            cy.get('app-domain-webhook-properties #webhook-secret-panel').as('secretPanel').should('be.visible');
            cy.get('@secretPanel').find('#webhook-secret-value').invoke('text').should('match', /^[a-f\d]{4}••••••••••$/);
            cy.get('@secretPanel').find('#webhook-secret-once-warning')
                .should('be.visible').and('contain.text', 'this secret is only available for you this time');

            // ...and it's gone after a reload
            cy.reload();
            cy.get('app-domain-webhook-properties #webhook-secret-panel').should('not.exist');
        });

        it('returns to the list on cancel', () => {
            cy.get('@webhookEdit').contains('a', 'Cancel').click();
            cy.isAt(webhooksPath);
        });
    });

    context('existing webhook', () => {

        it('shows and saves the current values', () => {
            cy.loginViaApi(USERS.ace, webhooksPath);
            webhookCreate({url: 'https://example.com/old', name: 'Old Name', isEnabled: false}).then((w: any) => {
                const editPath = `${webhooksPath}/${w.webhook.id}/edit`;
                cy.visit(editPath);
                makeAliases();

                // The form is prefilled from the webhook
                cy.get('@webhookEdit').find('h1').should('have.text', 'Edit webhook').and('be.visible');
                cy.get('@url')      .should('have.value', 'https://example.com/old');
                cy.get('@name')     .should('have.value', 'Old Name');
                cy.get('@isEnabled').should('not.be.checked');
                cy.get('@events').find('input[type=checkbox]').first().should('be.checked');

                // Change and save
                cy.get('@url') .setValue('https://example.com/new');
                cy.get('@name').setValue('New Name');
                cy.get('@isEnabled').click();
                cy.get('@btnSave').click();

                // We're back on the properties page, with the new values
                cy.isAt(`${webhooksPath}/${w.webhook.id}`);
                cy.toastCheckAndClose('data-saved');
                cy.get('#domainWebhookDetailTable').dlTexts().should('matrixMatch', [
                    ['Domain',         DOMAINS.localhost.host],
                    ['Label',          'New Name'],
                    ['Target URL',     'https://example.com/new'],
                    ['Events',         'Comment is created'],
                    ['Enabled',        '✔'],
                    ['Health',         'No deliveries yet'],
                    ['Signing secret', '(hidden)'],
                    ['Created',        null],
                ]);
            });
        });
    });
});
