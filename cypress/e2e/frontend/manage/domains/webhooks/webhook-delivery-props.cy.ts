import { DOMAINS, PATHS, REGEXES, TEST_PATHS, USERS, WEBHOOK_SINK_URL } from '../../../../../support/cy-utils';
import { WebhookDeliveryPage } from '../../../../../support/page-objects/webhook.pages';

context('Webhook Delivery page', () => {

    const domainId     = DOMAINS.localhost.id;
    const webhooksPath = PATHS.manage.domains.id(domainId).webhooks;

    /** Add an anonymous comment on the given page of the localhost domain via the Embed API. */
    const commentAdd = (path: string, markdown: string) =>
        cy.commentAddViaApi(domainId, path, null, markdown, 'Anonymous Ann').its('status').should('eq', 200);

    /** Register a webhook, provoke a delivery to it, and visit that delivery's page. */
    const visitDelivery = (webhookProps?: Partial<Cypress.Webhook>) =>
        cy.webhookCreateViaApi(domainId, webhookProps).then(({webhook: w}) =>
            cy.then(() => commentAdd(TEST_PATHS.comments, 'Deliver me'))
                .then(() => cy.webhookAwaitDelivery(w.id))
                .then(ds => {
                    cy.visit(`${webhooksPath}/${w.id}/deliveries/${ds[0].id}`);
                    cy.hasTitle('Webhook delivery');
                    return cy.wrap({webhook: w, delivery: ds[0]}, {log: false});
                }));

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        // Neither the webhook nor the delivery has to exist for the guard to kick in
        const path = `${webhooksPath}/00000000-0000-0000-0000-0000deadbeef/deliveries/00000000-0000-0000-0000-0000deadbeef`;

        [
            {name: 'superuser',  user: USERS.root,         dest: 'back'},
            {name: 'owner',      user: USERS.ace,          dest: 'back'},
            {name: 'moderator',  user: USERS.king,         dest: 'to Domain Manager', redir: PATHS.manage.domains},
            {name: 'non-domain', user: USERS.commenterOne, dest: 'to Domain Manager', redir: PATHS.manage.domains},
        ]
            .forEach(test =>
                it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                    cy.verifyRedirectsAfterLogin(path, test.user, test.redir)));
    });

    it('shows a successful delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        visitDelivery().then(({delivery}) => {
            WebhookDeliveryPage.verify();

            WebhookDeliveryPage.details().dlTexts().should('matrixMatch', [
                ['Event',           'Comment is created'],
                ['Status',          'Delivered'],
                ['Attempts',        '1'],
                ['Queued',          REGEXES.datetime],
                ['Last attempt',    REGEXES.datetime],
                ['Response code',   'HTTP 200'],
                ['Round-trip time', /^\d+ ms$/],
                ['Event ID',        REGEXES.uuid],
            ]);

            // The sent payload is pretty-printed, and carries the event the comment triggered
            WebhookDeliveryPage.payload().should('be.visible')
                .and('contain.text', '"eventType": "comment.created"')
                .and('contain.text', '"host": "' + DOMAINS.localhost.host + '"')
                // Personal data never makes it into a payload
                .and('not.contain.text', 'authorIp')
                .and('not.contain.text', 'authorCountry');

            // The stored response body is on display
            WebhookDeliveryPage.response().should('have.text', '{"received":true}');

            // No error on a successful delivery
            WebhookDeliveryPage.details().contains('dt', 'Error').should('not.exist');
            expect(delivery.status).eq('success');
        });
    });

    it('shows a failed delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);

        // A 4xx says the request itself is wrong, so it's never retried: the delivery fails outright
        visitDelivery({url: `${WEBHOOK_SINK_URL}?status=404`}).then(() => {
            WebhookDeliveryPage.verify();

            WebhookDeliveryPage.details().ddItem('Status')       .should('have.text', 'Failed');
            WebhookDeliveryPage.details().ddItem('Response code').should('have.text', 'HTTP 404');
            WebhookDeliveryPage.error().should('be.visible').and('contain.text', 'endpoint responded with 404');

            // Whatever the endpoint answered with is kept, so it's there to look at
            WebhookDeliveryPage.response().should('be.visible');
        });
    });

    it('sends the payload again', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        visitDelivery().then(({webhook, delivery}) => {
            WebhookDeliveryPage.verify();

            // Redelivery asks for a confirmation first
            WebhookDeliveryPage.btnRedeliver().click();
            cy.confirmationDialog(
                'Are you sure you want to send this payload again?' +
                'It will be queued as a new delivery, carrying the same event ID as the original one.')
                .dlgButtonClick('Send again');
            WebhookDeliveryPage.btnRedeliver().buttonDone('webhook-delivery-queued');

            // We land on the new delivery, which is a different record carrying the same event ID
            cy.isAt(new RegExp(`^${webhooksPath}/${webhook.id}/deliveries/[-a-f\\d]{36}$`));
            cy.location('pathname').should('not.contain', delivery.id);
            WebhookDeliveryPage.verify();
            WebhookDeliveryPage.details().ddItem('Event ID').should('have.text', delivery.eventId);

            // The sink ends up with two deliveries of the same event
            cy.webhookAwaitSink(2).should(ds => {
                expect(JSON.parse(ds[0].body).eventId).eq(JSON.parse(ds[1].body).eventId);
            });
        });
    });

    it('navigates back to the webhook', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        visitDelivery().then(({webhook}) => {
            WebhookDeliveryPage.verify();
            WebhookDeliveryPage.btnBack().click();
            cy.isAt(`${webhooksPath}/${webhook.id}`);
        });
    });
});
