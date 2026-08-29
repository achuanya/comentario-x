// noinspection BadExpressionStatementJS

import { DOMAINS, InstanceConfigKey, PATHS, REGEXES, TEST_PATHS, USERS, Util } from '../../../../../support/cy-utils';

context('Webhook Properties page', () => {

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

    const makeAliases = () => {
        cy.get('app-domain-webhook-properties').as('webhookProps');
        cy.get('@webhookProps').find('h1').should('have.text', 'Webhook properties').and('be.visible');
        cy.get('@webhookProps').find('#domainWebhookDetailTable').as('webhookDetails');
        cy.get('@webhookProps').find('#btn-edit-webhook')  .as('btnEdit')  .should('be.visible');
        cy.get('@webhookProps').find('#btn-test-webhook')  .as('btnTest')  .should('be.visible');
        cy.get('@webhookProps').find('#btn-rotate-secret') .as('btnRotate').should('be.visible');
        cy.get('@webhookProps').find('#btn-delete-webhook').as('btnDelete').should('be.visible');
        cy.get('@webhookProps').contains('a', 'Back to webhook list').as('btnBack').should('be.visible');
        cy.get('@webhookProps').find('app-webhook-delivery-list').as('deliveryList').should('be.visible');
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        // The webhook doesn't have to exist for the guard to kick in
        const path = `${webhooksPath}/00000000-0000-0000-0000-0000deadbeef`;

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

    it('shows webhook properties', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate({url: 'https://example.com/hook', name: 'My Integration'}).then(w => {
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            cy.get('@webhookDetails').dlTexts().should('matrixMatch', [
                ['Domain',         DOMAINS.localhost.host],
                ['Label',          'My Integration'],
                ['Target URL',     'https://example.com/hook'],
                ['Events',         'Comment is created'],
                ['Enabled',        '✔'],
                ['Health',         'No deliveries yet'],
                ['Signing secret', '(hidden)'],
                ['Created',        REGEXES.datetime],
            ]);

            // The delivery log is empty
            cy.get('@deliveryList').verifyListFooter(0, false);

            // The Edit button leads to the edit page
            cy.get('@btnEdit').click();
            cy.isAt(`${webhooksPath}/${w.id}/edit`);
        });
    });

    it('navigates back to the webhook list', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            cy.get('@btnBack').click();
            cy.isAt(webhooksPath);
            cy.get('app-domain-webhook-manager').verifyListFooter(1, false);
        });
    });

    it('reports a successful test delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            cy.get('@btnTest').click();
            cy.get('@webhookProps').find('#webhook-test-result').as('testResult').should('be.visible').and('have.class', 'alert-success');
            cy.get('@testResult').find('#webhook-test-verdict') .should('have.text', 'The endpoint accepted the test event.');
            cy.get('@testResult').find('#webhook-test-code')    .should('contain.text', 'HTTP 200');
            cy.get('@testResult').find('#webhook-test-response').should('have.text', '{"received":true}');
            cy.get('@testResult').find('#webhook-test-error')   .should('not.exist');

            // The sink has received a correctly signed ping, and the test wasn't recorded in the delivery log
            cy.backendGetWebhookDeliveries().should(ds => {
                expect(ds).length(1);
                expect(ds[0].signatureValid).true;
                expect(JSON.parse(ds[0].body).eventType).eq('ping');
            });
            cy.get('@deliveryList').verifyListFooter(0, false);
        });
    });

    it('reports a failed test delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate({url: `${sinkUrl}?status=503`}).then(w => {
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            cy.get('@btnTest').click();
            cy.get('@webhookProps').find('#webhook-test-result').as('testResult').should('be.visible').and('have.class', 'alert-danger');
            cy.get('@testResult').find('#webhook-test-verdict').should('have.text', 'The test event was not accepted.');
            cy.get('@testResult').find('#webhook-test-code')   .should('contain.text', 'HTTP 503');
            cy.get('@testResult').find('#webhook-test-error')  .should('be.visible');
        });
    });

    it('rotates the signing secret', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            cy.visit(`${webhooksPath}/${w.id}`, Util.stubWriteText);
            makeAliases();

            // No secret is on display until one is generated
            cy.get('@webhookProps').find('#webhook-secret-panel').should('not.exist');

            // Rotation asks for a confirmation first
            cy.get('@btnRotate').click();
            cy.confirmationDialog(
                'Are you sure you want to generate a new signing secret for this webhook?' +
                'The current secret will stop working immediately, and you\'ll have to reconfigure the receiving end.')
                .dlgButtonClick('Generate new secret');

            // The new secret is shown once
            cy.get('@webhookProps').find('#webhook-secret-panel').as('secretPanel').should('be.visible');
            cy.get('@secretPanel').find('#webhook-secret-value').invoke('text').should('match', /^[a-f\d]{4}••••••••••$/);
            cy.get('@secretPanel').find('#webhook-secret-once-warning').should('be.visible');

            // Test copying it
            cy.get('@secretPanel').contains('button', 'Copy').click();
            cy.get('@writeText').should('be.calledWithMatch', /^[a-f\d]{64}$/);

            // ...and it's gone after a reload
            cy.reload();
            cy.get('app-domain-webhook-properties #webhook-secret-panel').should('not.exist');
        });
    });

    it('deletes the webhook', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            cy.get('@btnDelete').click();
            cy.confirmationDialog(
                'Are you sure you want to delete this webhook?' +
                'This will also delete its entire delivery log.' +
                'Please note: this action cannot be undone.')
                .dlgButtonClick('Delete webhook');

            // We're back on the (now empty) list
            cy.isAt(webhooksPath);
            cy.toastCheckAndClose('domain-webhook-deleted');
            cy.get('app-domain-webhook-manager').verifyListFooter(0, false);
        });
    });

    it('shows a delivered event in the log', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            // Post a comment, which fires a comment.created event, and wait for it to land
            commentAdd(TEST_PATHS.comments, 'Log me');
            cy.webhookAwaitDelivery(w.id);

            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            // The webhook now reports itself healthy
            cy.get('@webhookDetails').ddItem('Health').should('contain.text', 'Healthy');

            // The delivery shows up in the log
            cy.get('@deliveryList').verifyListFooter(1, false);
            cy.get('@deliveryList').find('#webhook-delivery-list .list-group-item').first().as('delivery');
            cy.get('@delivery').find('.webhook-delivery-event').should('have.text', 'Comment is created');
            cy.get('@delivery').find('.webhook-delivery-code') .should('have.text', 'HTTP 200');
            cy.get('@delivery').find('.webhook-delivery-time') .invoke('text').should('match', REGEXES.datetime);
        });
    });

    it('filters the delivery log by status', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            commentAdd(TEST_PATHS.comments, 'Log me');
            cy.webhookAwaitDelivery(w.id);

            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();
            cy.get('@deliveryList').find('#filterDeliveryStatus').as('statusFilter').should('have.value', '');

            // The delivery succeeded, so it's there under "Delivered" and absent under "Failed"
            cy.get('@statusFilter').select('success');
            cy.get('@deliveryList').verifyListFooter(1, false);
            cy.get('@statusFilter').select('failed');
            cy.get('@deliveryList').verifyListFooter(0, false);
        });
    });

    it('disables the mutating actions while webhooks are switched off', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        webhookCreate().then(w => {
            cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
            cy.visit(`${webhooksPath}/${w.id}`);
            makeAliases();

            // Editing, testing and rotating are off the table, but deleting stays possible
            cy.get('@btnEdit')  .should('have.class', 'disabled');
            cy.get('@btnTest')  .should('be.disabled');
            cy.get('@btnRotate').should('be.disabled');
            cy.get('@btnDelete').should('be.enabled');
        });
    });
});
