/**
 * Page object for the Webhook Manager page, which lists the webhooks registered on a domain.
 */
export class WebhookManagerPage {

    /** Page host element. */
    static readonly host = () => cy.get('app-domain-webhook-manager');

    /** Header. */
    static readonly heading     = () => this.host().find('h1');
    static readonly domainBadge = () => this.host().find('header app-domain-badge');

    /** Toolbar. */
    static readonly btnNew       = () => this.host().find('#btn-new-webhook');
    static readonly filterString = () => this.host().find('#filterPattern');

    /** Webhook list. */
    static readonly list      = () => this.host().find('#domain-webhook-list');
    static readonly listItems = () => this.list().find('.list-group-item');

    /** Notices shown when webhooks are switched off instance-wide, or the domain has used its last slot up. */
    static readonly disabledWarning = () => this.host().find('#webhooks-disabled-warning');
    static readonly fullNotice      = () => this.host().find('#webhooks-full-notice');

    /**
     * Verify the page is up, and wait for the webhook list to render.
     * @param domainHost Host of the domain the webhooks belong to.
     * @param hasItems Whether the list is expected to hold at least one webhook.
     */
    static verify(domainHost: string, hasItems: boolean) {
        this.heading()     .should('have.text', 'Webhooks').and('be.visible');
        this.domainBadge() .should('have.text', domainHost);
        this.btnNew()      .should('be.visible');
        this.filterString().should('have.value', '');
        this.listItems()   .should(hasItems ? 'have.length.above' : 'have.length', 0);
    }
}

/**
 * Page object for the Webhook Edit page, which serves both the new and the existing webhook.
 */
export class WebhookEditPage {

    /** Page host element. */
    static readonly host = () => cy.get('app-domain-webhook-edit');

    /** Header. */
    static readonly heading = () => this.host().find('h1');

    /** Form controls. The name is the user-provided label of the webhook. */
    static readonly inputUrl     = () => this.host().find('#url');
    static readonly inputName    = () => this.host().find('#name');
    static readonly inputEnabled = () => this.host().find('#isEnabled');
    static readonly events       = () => this.host().find('#webhook-events');
    static readonly eventBoxes   = () => this.events().find('input[type=checkbox]');
    static readonly btnSave      = () => this.host().contains('button', 'Save');
    static readonly btnCancel    = () => this.host().contains('a', 'Cancel');

    /** Verify the page is up and its form is settled. */
    static verify() {
        // Wait for the event type registry to arrive: the form is rebuilt from it, which resets the inputs. It's the
        // arrival that matters here, not how many event types the backend happens to know
        this.eventBoxes().should('have.length.above', 0);
    }
}

/**
 * Page object for the Webhook Properties page, including the delivery log it embeds.
 */
export class WebhookPropsPage {

    /** Page host element. */
    static readonly host = () => cy.get('app-domain-webhook-properties');

    /** Header. */
    static readonly heading = () => this.host().find('h1');

    /** Webhook detail table. */
    static readonly details = () => this.host().find('#domainWebhookDetailTable');

    /** Event type badges in the webhook detail table. */
    static readonly detailEvents = () => this.details().find('#webhook-detail-events');

    /** Toolbar. */
    static readonly btnEdit   = () => this.host().find('#btn-edit-webhook');
    static readonly btnTest   = () => this.host().find('#btn-test-webhook');
    static readonly btnRotate = () => this.host().find('#btn-rotate-secret');
    static readonly btnDelete = () => this.host().find('#btn-delete-webhook');
    static readonly btnBack   = () => this.host().contains('a', 'Back to webhook list');

    /** Result panel of a test delivery, which only exists after the Test button has been clicked. */
    static readonly testResult   = () => this.host().find('#webhook-test-result');
    static readonly testVerdict  = () => this.testResult().find('#webhook-test-verdict');
    static readonly testCode     = () => this.testResult().find('#webhook-test-code');
    static readonly testResponse = () => this.testResult().find('#webhook-test-response');
    static readonly testError    = () => this.testResult().find('#webhook-test-error');

    /** Signing secret panel, which is only on display right after the secret has been generated. */
    static readonly secretPanel       = () => this.host().find('#webhook-secret-panel');
    static readonly secretValue       = () => this.secretPanel().find('#webhook-secret-value');
    static readonly secretOnceWarning = () => this.secretPanel().find('#webhook-secret-once-warning');
    static readonly secretBtnCopy     = () => this.secretPanel().contains('button', 'Copy');

    /** Embedded delivery log. */
    static readonly deliveryList         = () => this.host().find('app-webhook-delivery-list');
    static readonly deliveryItems        = () => this.deliveryList().find('#webhook-delivery-list .list-group-item');
    static readonly deliveryStatusFilter = () => this.deliveryList().find('#filterDeliveryStatus');

    /** Verify the page is up. */
    static verify() {
        this.heading()  .should('have.text', 'Webhook properties').and('be.visible');
        this.btnEdit()  .should('be.visible');
        this.btnTest()  .should('be.visible');
        this.btnRotate().should('be.visible');
        this.btnDelete().should('be.visible');
        this.btnBack()  .should('be.visible');
        this.deliveryList().should('be.visible');
    }
}

/**
 * Page object for the Webhook Delivery page.
 */
export class WebhookDeliveryPage {

    /** Page host element. */
    static readonly host = () => cy.get('app-webhook-delivery-properties');

    /** Header. */
    static readonly heading = () => this.host().find('h1');

    /** Delivery detail table. */
    static readonly details = () => this.host().find('#webhookDeliveryDetailTable');

    /** Toolbar. */
    static readonly btnRedeliver = () => this.host().find('#btn-redeliver');
    static readonly btnBack      = () => this.host().contains('a', 'Back to webhook');

    /** Sent payload, the response it earned, and the error, if the delivery failed. */
    static readonly payload  = () => this.host().find('#delivery-payload');
    static readonly response = () => this.host().find('#delivery-response');
    static readonly error    = () => this.host().find('#delivery-detail-error');

    /** Verify the page is up. */
    static verify() {
        this.heading()     .should('have.text', 'Webhook delivery').and('be.visible');
        this.btnRedeliver().should('be.visible');
    }
}
