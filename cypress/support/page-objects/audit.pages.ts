import { ListFilter } from './list-filter.page';

/**
 * Page object for an audit entry list, wherever it's embedded: the audit log, domain activity, user properties, or
 * profile. Each accessor takes a selector of the element containing the list.
 */
export class AuditEntryList {

    /** Entries of the list. */
    static readonly entries = (container: string) => cy.get(container).find('.audit-entry');

    /** Messages of the entries, retrying until the assertion that follows holds. */
    static readonly messages = (container: string) => cy.get(container).texts('.audit-entry-message');

    /** Outcomes of the entries. Only failed and denied actions show one. */
    static readonly outcomes = (container: string) => cy.get(container).find('.audit-entry-outcome');

    /** Toggles expanding the entries, and the IPs shown in the expanded ones. */
    static readonly toggles = (container: string) => cy.get(container).find('.audit-entry-toggle');
    static readonly ips     = (container: string) => cy.get(container).find('.audit-entry-ip');
}

/**
 * Page object for a single audit entry. Each accessor takes the entry element, as found with AuditEntryList.entries().
 */
export class AuditEntry {

    /** Summary line. */
    static readonly actorLink  = (entry: Cypress.Chainable) => entry.find('.audit-entry-actor a');
    static readonly objectLink = (entry: Cypress.Chainable) => entry.find('.audit-entry-object a');
    static readonly toggle     = (entry: Cypress.Chainable) => entry.find('.audit-entry-toggle');

    /** Details, only there when the entry is expanded. */
    static readonly details         = (entry: Cypress.Chainable) => entry.find('.audit-entry-details');
    static readonly changeCells     = (entry: Cypress.Chainable) => entry.find('.audit-entry-changes tbody td');
    static readonly action          = (entry: Cypress.Chainable) => entry.find('.audit-entry-action');
    static readonly audience        = (entry: Cypress.Chainable) => entry.find('.audit-entry-audience');
    static readonly correlation     = (entry: Cypress.Chainable) => entry.find('.audit-entry-correlation');
    static readonly correlationLink = (entry: Cypress.Chainable) => entry.find('.audit-entry-correlation-link');
}

/**
 * Page object for the Audit log page, the instance-wide log for superusers.
 */
export class AuditLogPage {

    /** Selector of the entry list, for AuditEntryList. */
    static readonly list = '#audit-log';

    /** Page host element. */
    static readonly host = () => cy.get('app-audit-log');

    /** Header. */
    static readonly heading = () => this.host().find('h1');

    /** Tags narrowing the log down to what's given in the query, along with their Remove buttons. */
    static readonly queryTags      = () =>
        ListFilter.tags().filter('[data-criterion="actorUserId"], [data-criterion="objectId"], [data-criterion="domainId"]');
    static readonly queryTagRemove = () => this.queryTags().find('button');

    /** Verify the page is up. */
    static verify() {
        this.heading().should('have.text', 'Audit log').and('be.visible');
        ListFilter.btnDropdown().should('be.visible');
    }
}

/**
 * Page object for the domain's Activity page, the audit log of a single domain.
 */
export class DomainAuditPage {

    /** Selector of the entry list, for AuditEntryList. */
    static readonly list = '#domain-audit';

    /** Page host element. */
    static readonly host = () => cy.get('app-domain-audit');

    /** Header. */
    static readonly heading = () => this.host().find('h1');

    /** Verify the page is up. */
    static verify() {
        this.heading().should('have.text', 'Activity').and('be.visible');
    }
}
