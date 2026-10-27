import { DOMAINS, PATHS, USERS } from '../../../../../support/cy-utils';
import { WebhookEditPage, WebhookPropsPage } from '../../../../../support/page-objects/webhook.pages';

context('Webhook Edit page', () => {

    const domainId     = DOMAINS.localhost.id;
    const webhooksPath = PATHS.manage.domains.id(domainId).webhooks;
    const newPath      = `${webhooksPath}/new`;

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
            cy.hasTitle('New webhook');
            WebhookEditPage.verify();
        });

        it('shows an empty form', () => {
            WebhookEditPage.heading()     .should('have.text', 'New webhook').and('be.visible');
            WebhookEditPage.inputUrl()    .should('have.value', '');
            WebhookEditPage.inputName()   .should('have.value', '');
            WebhookEditPage.inputEnabled().should('be.checked');

            // Only subscribable event types are offered (which 'ping' isn't), sorted by ID, and none is preselected
            WebhookEditPage.eventBoxes().should('have.length', 5).and('not.be.checked');
            WebhookEditPage.events().texts('label').should('arrayMatch', [
                'Comment is approved' + ' comment.approved',
                'Comment is created'  + ' comment.created',
                'Comment is deleted'  + ' comment.deleted',
                'Comment is rejected' + ' comment.rejected',
                'Comment is updated'  + ' comment.updated',
            ]);
        });

        it('validates the target URL', () => {
            // Insecure URLs are allowed in the e2e configuration
            WebhookEditPage.inputUrl().focus().blur().verifyUrlInputValidation(true, false);
        });

        it('refuses to save without an event', () => {
            WebhookEditPage.inputUrl().setValue('https://example.com/hook');
            WebhookEditPage.btnSave().click();

            // We're still on the same page, and the event selection is flagged
            cy.isAt(newPath);
            WebhookEditPage.events().should('contain.text', 'Please select at least one event.');
        });

        it('creates a webhook and discloses its secret once', () => {
            WebhookEditPage.inputUrl() .setValue('https://example.com/my-hook');
            WebhookEditPage.inputName().setValue('My Integration');

            // Subscribe to comment.created and comment.deleted
            WebhookEditPage.eventBoxes().eq(1).click();
            WebhookEditPage.eventBoxes().eq(2).click();
            WebhookEditPage.btnSave().click().buttonDone('data-saved');

            // We land on the properties page of the new webhook
            cy.isAt(new RegExp(`^${webhooksPath}/[-a-f\\d]{36}$`));

            // The generated secret is shown exactly once, with a warning saying so
            WebhookPropsPage.secretPanel().should('be.visible');
            WebhookPropsPage.secretValue().invoke('text').should('match', /^[a-f\d]{4}••••••••••$/);
            WebhookPropsPage.secretOnceWarning()
                .should('be.visible').and('contain.text', 'this secret is only available for you this time');

            // ...and it's gone after a reload
            cy.reload();
            WebhookPropsPage.secretPanel().should('not.exist');

            // Both subscriptions are stored, listed in the same, ID-sorted order
            WebhookPropsPage.detailEvents().texts('.badge').should('arrayMatch', ['Comment is created', 'Comment is deleted']);
        });

        it('returns to the list on cancel', () => {
            WebhookEditPage.btnCancel().click();
            cy.isAt(webhooksPath);
        });
    });

    context('existing webhook', () => {

        it('shows and saves the current values', () => {
            cy.loginViaApi(USERS.ace, webhooksPath);
            cy.webhookCreateViaApi(domainId, {url: 'https://example.com/old', name: 'Old Name', isEnabled: false}).then(({webhook}) => {
                cy.visit(`${webhooksPath}/${webhook.id}/edit`);
                cy.hasTitle('Edit webhook');
                WebhookEditPage.verify();

                // The form is prefilled from the webhook
                WebhookEditPage.heading()     .should('have.text', 'Edit webhook').and('be.visible');
                WebhookEditPage.inputUrl()    .should('have.value', 'https://example.com/old');
                WebhookEditPage.inputName()   .should('have.value', 'Old Name');
                WebhookEditPage.inputEnabled().should('not.be.checked');
                // Only the event type it's subscribed to is checked: comment.created, the second of the five
                WebhookEditPage.eventBoxes().eq(1).should('be.checked');
                WebhookEditPage.eventBoxes().not(':eq(1)').should('not.be.checked');

                // Change and save
                WebhookEditPage.inputUrl() .setValue('https://example.com/new');
                WebhookEditPage.inputName().setValue('New Name');
                WebhookEditPage.inputEnabled().click();
                WebhookEditPage.btnSave().click().buttonDone('data-saved');

                // We're back on the properties page, with the new values
                cy.isAt(`${webhooksPath}/${webhook.id}`);
                WebhookPropsPage.details().dlTexts().should('matrixMatch', [
                    ['Domain',         DOMAINS.localhost.host],
                    ['Label',          'New Name'],
                    ['Target URL',     'https://example.com/new'],
                    ['Events',         'Comment is created'],
                    ['Enabled',        'Yes'],
                    ['Health',         'No deliveries yet'],
                    ['Signing secret', '(hidden)'],
                    ['Created',        null],
                ]);
            });
        });
    });
});
