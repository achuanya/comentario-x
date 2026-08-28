import { DOMAINS, PATHS, REGEXES, TEST_PATHS, USERS } from '../../../../../support/cy-utils';

context('Webhook Delivery page', () => {

    const domainId     = DOMAINS.localhost.id;
    const webhooksPath = PATHS.manage.domains.id(domainId).webhooks;

    /** URL of the backend's webhook sink, which stands in for the third-party server a webhook would point at. */
    const sinkUrl = `${Cypress.config('baseUrl')}/api/e2e/webhook-sink`;

    /** Register a webhook on the localhost domain via the API. The user must be logged in and own the domain. */
    const webhookCreate = (props?: any) =>
        cy.request('POST', `/api/domain-webhooks?domain=${domainId}`, {url: sinkUrl, isEnabled: true, events: ['comment.created'], ...props})
            .then(r => {
                expect(r.status).eq(200);
                return r.body.webhook;
            });

    /** Add an anonymous comment on the given page of the localhost domain via the Embed API. */
    const commentAdd = (path: string, markdown: string) =>
        cy.request('PUT', '/api/embed/comments', {domainId, path, markdown, unregistered: true, authorName: 'Anonymous Ann'})
            .its('status').should('eq', 200);

    /** Register a webhook, provoke a delivery to it, and visit that delivery's page. */
    const visitDelivery = (webhookProps?: any) =>
        webhookCreate(webhookProps).then(w =>
            cy.then(() => commentAdd(TEST_PATHS.comments, 'Deliver me'))
                .then(() => cy.webhookAwaitDelivery(w.id))
                .then(ds => {
                    cy.visit(`${webhooksPath}/${w.id}/deliveries/${ds[0].id}`);
                    return cy.wrap({webhook: w, delivery: ds[0]}, {log: false});
                }));

    const makeAliases = () => {
        cy.get('app-webhook-delivery-properties').as('deliveryProps');
        cy.get('@deliveryProps').find('h1').should('have.text', 'Webhook delivery').and('be.visible');
        cy.get('@deliveryProps').find('#webhookDeliveryDetailTable').as('deliveryDetails');
        cy.get('@deliveryProps').find('#btn-redeliver').as('btnRedeliver').should('be.visible');
    };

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
        visitDelivery().then(({delivery}: any) => {
            makeAliases();

            cy.get('@deliveryDetails').dlTexts().should('matrixMatch', [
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
            cy.get('@deliveryProps').find('#delivery-payload').as('payload').should('be.visible');
            cy.get('@payload').should('contain.text', '"eventType": "comment.created"');
            cy.get('@payload').should('contain.text', '"host": "' + DOMAINS.localhost.host + '"');

            // Personal data never makes it into a payload
            cy.get('@payload').should('not.contain.text', 'authorIp');
            cy.get('@payload').should('not.contain.text', 'authorCountry');

            // The stored response body is on display
            cy.get('@deliveryProps').find('#delivery-response').should('have.text', '{"received":true}');

            // No error on a successful delivery
            cy.get('@deliveryDetails').contains('dt', 'Error').should('not.exist');
            expect(delivery.status).eq('success');
        });
    });

    it('shows a failed delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);

        // A 4xx says the request itself is wrong, so it's never retried: the delivery fails outright
        visitDelivery({url: `${sinkUrl}?status=404`}).then(() => {
            makeAliases();

            cy.get('@deliveryDetails').ddItem('Status')       .should('have.text', 'Failed');
            cy.get('@deliveryDetails').ddItem('Response code').should('have.text', 'HTTP 404');
            cy.get('@deliveryProps').find('#delivery-detail-error').should('be.visible')
                .and('contain.text', 'endpoint responded with 404');

            // Whatever the endpoint answered with is kept, so it's there to look at
            cy.get('@deliveryProps').find('#delivery-response').should('be.visible');
        });
    });

    it('sends the payload again', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        visitDelivery().then(({webhook, delivery}: any) => {
            makeAliases();

            // Redelivery asks for a confirmation first
            cy.get('@btnRedeliver').click();
            cy.confirmationDialog(
                'Are you sure you want to send this payload again?' +
                'It will be queued as a new delivery, carrying the same event ID as the original one.')
                .dlgButtonClick('Send again');

            // We land on the new delivery, which is a different record carrying the same event ID
            cy.toastCheckAndClose('webhook-delivery-queued');
            cy.isAt(new RegExp(`^${webhooksPath}/${webhook.id}/deliveries/[-a-f\\d]{36}$`));
            cy.location('pathname').should('not.contain', delivery.id);
            makeAliases();
            cy.get('@deliveryDetails').ddItem('Event ID').should('have.text', delivery.eventId);

            // The sink ends up with two deliveries of the same event
            cy.backendGetWebhookDeliveries().should(ds => {
                expect(ds).length.at.least(2);
                expect(JSON.parse(ds[0].body).eventId).eq(JSON.parse(ds[1].body).eventId);
            });
        });
    });

    it('navigates back to the webhook', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        visitDelivery().then(({webhook}: any) => {
            makeAliases();
            cy.get('@deliveryProps').contains('a', 'Back to webhook').click();
            cy.isAt(`${webhooksPath}/${webhook.id}`);
        });
    });
});
