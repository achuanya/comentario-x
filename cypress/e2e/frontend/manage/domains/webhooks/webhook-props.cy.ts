// noinspection BadExpressionStatementJS

import { DOMAINS, InstanceConfigKey, PATHS, REGEXES, TEST_PATHS, USERS, Util, WEBHOOK_SINK_URL } from '../../../../../support/cy-utils';
import { WebhookManagerPage, WebhookPropsPage } from '../../../../../support/page-objects/webhook.pages';

context('Webhook Properties page', () => {

    const domainId     = DOMAINS.localhost.id;
    const webhooksPath = PATHS.manage.domains.id(domainId).webhooks;

    /** Add an anonymous comment on the given page of the localhost domain via the Embed API. */
    const commentAdd = (path: string, markdown: string) =>
        cy.commentAddViaApi(domainId, path, null, markdown, 'Anonymous Ann').its('status').should('eq', 200);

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
        cy.webhookCreateViaApi(domainId, {url: 'https://example.com/hook', name: 'My Integration'}).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`);
            cy.hasTitle('Webhook properties');
            WebhookPropsPage.verify();

            WebhookPropsPage.details().dlTexts().should('matrixMatch', [
                ['Domain',         DOMAINS.localhost.host],
                ['Label',          'My Integration'],
                ['Target URL',     'https://example.com/hook'],
                ['Events',         'Comment is created'],
                ['Enabled',        'Yes'],
                ['Health',         'No deliveries yet'],
                ['Signing secret', '(hidden)'],
                ['Created',        REGEXES.datetime],
            ]);

            // The delivery log is empty
            WebhookPropsPage.deliveryList().verifyListFooter(0, false);

            // The Edit button leads to the edit page
            WebhookPropsPage.btnEdit().click();
            cy.isAt(`${webhooksPath}/${w.id}/edit`);
        });
    });

    it('navigates back to the webhook list', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            WebhookPropsPage.btnBack().click();
            cy.isAt(webhooksPath);
            WebhookManagerPage.host().verifyListFooter(1, false);
        });
    });

    it('reports a successful test delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            WebhookPropsPage.btnTest().click();
            WebhookPropsPage.testResult()  .should('be.visible').find('.notice').should('have.class', 'notice-success');
            WebhookPropsPage.testVerdict() .should('have.text', 'The endpoint accepted the test event.');
            WebhookPropsPage.testCode()    .should('contain.text', 'HTTP 200');
            WebhookPropsPage.testResponse().should('have.text', '{"received":true}');
            WebhookPropsPage.testError()   .should('not.exist');

            // The sink has received a correctly signed ping, and the test wasn't recorded in the delivery log
            cy.backendGetWebhookDeliveries().should(ds => {
                expect(ds).length(1);
                expect(ds[0].signatureValid).true;
                expect(JSON.parse(ds[0].body).eventType).eq('ping');
            });
            WebhookPropsPage.deliveryList().verifyListFooter(0, false);
        });
    });

    it('reports a failed test delivery', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId, {url: `${WEBHOOK_SINK_URL}?status=503`}).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            WebhookPropsPage.btnTest().click();
            WebhookPropsPage.testResult() .should('be.visible').find('.notice').should('have.class', 'notice-error');
            WebhookPropsPage.testVerdict().should('have.text', 'The test event was not accepted.');
            WebhookPropsPage.testCode()   .should('contain.text', 'HTTP 503');
            WebhookPropsPage.testError()  .should('be.visible');
        });
    });

    it('rotates the signing secret', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`, Util.stubWriteText);
            WebhookPropsPage.verify();

            // No secret is on display until one is generated
            WebhookPropsPage.secretPanel().should('not.exist');

            // Rotation asks for a confirmation first
            WebhookPropsPage.btnRotate().click();
            cy.confirmationDialog(
                'Are you sure you want to generate a new signing secret for this webhook?' +
                'The current secret will stop working immediately, and you\'ll have to reconfigure the receiving end.')
                .dlgButtonClick('Generate new secret');

            // The new secret is shown once
            WebhookPropsPage.secretPanel().should('be.visible');
            WebhookPropsPage.secretValue().invoke('text').should('match', /^[a-f\d]{4}••••••••••$/);
            WebhookPropsPage.secretOnceWarning().should('be.visible');

            // Test copying it
            WebhookPropsPage.secretBtnCopy().click();
            cy.get('@writeText').should('be.calledWithMatch', /^[a-f\d]{64}$/);

            // ...and it's gone after a reload
            cy.reload();
            WebhookPropsPage.secretPanel().should('not.exist');
        });
    });

    it('deletes the webhook', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            WebhookPropsPage.btnDelete().click();
            cy.confirmationDialog(
                'Are you sure you want to delete this webhook?' +
                'This will also delete its entire delivery log.' +
                'Please note: this action cannot be undone.')
                .dlgButtonClick('Delete webhook');
            WebhookPropsPage.btnDelete().buttonDone('domain-webhook-deleted');

            // We're back on the (now empty) list
            cy.isAt(webhooksPath);
            WebhookManagerPage.host().verifyListFooter(0, false);
        });
    });

    it('shows a delivered event in the log', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            // Post a comment, which fires a comment.created event, and wait for it to land
            commentAdd(TEST_PATHS.comments, 'Log me');
            cy.webhookAwaitDelivery(w.id);

            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            // The webhook now reports itself healthy
            WebhookPropsPage.details().ddItem('Health').should('contain.text', 'Healthy');

            // The delivery shows up in the log
            WebhookPropsPage.deliveryList().verifyListFooter(1, false);
            WebhookPropsPage.deliveryItems().first().as('delivery');
            cy.get('@delivery').find('.webhook-delivery-event').should('have.text', 'Comment is created');
            cy.get('@delivery').find('.webhook-delivery-code') .should('have.text', 'HTTP 200');
            cy.get('@delivery').find('.webhook-delivery-time') .invoke('text').should('match', REGEXES.datetime);
        });
    });

    it('filters the delivery log by status', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            commentAdd(TEST_PATHS.comments, 'Log me');
            cy.webhookAwaitDelivery(w.id);

            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();
            WebhookPropsPage.deliveryStatusFilter().should('have.value', '');

            // The delivery succeeded, so it's there under "Delivered" and absent under "Failed"
            WebhookPropsPage.deliveryStatusFilter().select('success');
            WebhookPropsPage.deliveryList().verifyListFooter(1, false);
            WebhookPropsPage.deliveryStatusFilter().select('failed');
            WebhookPropsPage.deliveryList().verifyListFooter(0, false);
        });
    });

    it('disables the mutating actions while webhooks are switched off', () => {
        cy.loginViaApi(USERS.ace, webhooksPath);
        cy.webhookCreateViaApi(domainId).then(({webhook: w}) => {
            cy.backendUpdateDynConfig({[InstanceConfigKey.integrationsWebhooksEnabled]: false});
            cy.visit(`${webhooksPath}/${w.id}`);
            WebhookPropsPage.verify();

            // Editing, testing and rotating are off the table, but deleting stays possible
            WebhookPropsPage.btnEdit()  .should('have.class', 'disabled');
            WebhookPropsPage.btnTest()  .should('be.disabled');
            WebhookPropsPage.btnRotate().should('be.disabled');
            WebhookPropsPage.btnDelete().should('be.enabled');
        });
    });
});
