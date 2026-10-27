import { DOMAIN_PAGES, DOMAINS, PATHS, USERS } from '../../../support/cy-utils';
import { AuditEntry, AuditEntryList, AuditLogPage, DomainAuditPage } from '../../../support/page-objects/audit.pages';
import { ListFilter } from '../../../support/page-objects/list-filter.page';

context('Audit log', () => {

    const domainPath = PATHS.manage.domains.id(DOMAINS.localhost.id);

    /** Make localhost read-only on behalf of Ace, its owner, which records an entry about the domain. */
    const makeReadonly = () => {
        cy.loginViaApi(USERS.ace);
        cy.request('PUT', `/api/domains/${DOMAINS.localhost.id}/readonly`, {readonly: true}).its('status').should('eq', 204);
        cy.clearCookies();
    };

    /** Fail to sign in as King, which records a failed attempt. */
    const failLogin = () =>
        cy.request({method: 'POST', url: '/api/auth/login', body: {email: USERS.king.email, password: 'wrong'}, failOnStatusCode: false})
            .its('status').should('eq', 401);

    beforeEach(cy.backendReset);

    context('page', () => {

        it('redirects superuser to login and back', () =>
            cy.verifyRedirectsAfterLogin(PATHS.manage.audit, USERS.root));

        it('redirects regular user to login and to Dashboard', () =>
            cy.verifyRedirectsAfterLogin(PATHS.manage.audit, USERS.ace, PATHS.manage.dashboard));

        it('lists, filters, and expands entries', () => {
            makeReadonly();
            failLogin();
            cy.loginViaApi(USERS.root, PATHS.manage.audit);
            cy.hasTitle('Audit log');
            AuditLogPage.verify();

            // Newest first
            AuditEntryList.messages(AuditLogPage.list)
                .should('deep.eq', ['Signed in', 'Failed to sign in', 'Changed domain read-only status', 'Signed in']);

            // There's nothing to clear yet
            ListFilter.btnClear().should('be.disabled');

            // Filter by outcome: picking an option applies it right away
            ListFilter.open('outcome');
            ListFilter.dialogTitle().should('have.text', 'Outcome');
            ListFilter.btnApply().should('not.exist');
            ListFilter.options().texts().should('deep.eq', ['Succeeded', 'Denied', 'Failed']);
            ListFilter.option('failed').click();
            ListFilter.dialog().should('not.exist');
            ListFilter.tags().should('have.length', 1).and('contain.text', 'Outcome').and('contain.text', 'Failed');
            ListFilter.criterion('outcome').should('be.disabled');
            AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Failed to sign in']);
            AuditEntryList.outcomes(AuditLogPage.list).should('have.text', 'Failed');
            ListFilter.tag('outcome').find('button').click();
            ListFilter.tags().should('not.exist');

            // Filter by action, an invalid one being marked as such and not applied
            ListFilter.open('action');
            ListFilter.inputValue().should('be.focused').type('domain_');
            ListFilter.inputValue().should('have.class', 'is-invalid');
            ListFilter.btnApply().should('be.disabled');
            ListFilter.inputValue().clear().type('domain.{enter}');
            ListFilter.dialog().should('not.exist');
            ListFilter.tags().should('have.length', 1).and('contain.text', 'domain.');
            AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Changed domain read-only status']);

            // Clear the filter
            ListFilter.clear();
            ListFilter.tags().should('not.exist');
            AuditEntryList.messages(AuditLogPage.list).should('have.length', 4);

            // Filter by action again, to expand the entry
            ListFilter.enter('action', 'domain.');
            AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Changed domain read-only status']);

            // Expand the entry
            AuditEntryList.entries(AuditLogPage.list).as('entry');
            AuditEntry.actorLink(cy.get('@entry')).should('have.text', `${USERS.ace.name} <${USERS.ace.email}>`)
                .and('have.attr', 'href', `/en/manage/users/${USERS.ace.id}`);
            AuditEntry.objectLink(cy.get('@entry')).should('have.text', DOMAINS.localhost.host)
                .and('have.attr', 'href', domainPath.props);
            AuditEntry.details(cy.get('@entry')).should('not.exist');
            AuditEntry.toggle(cy.get('@entry')).click();
            AuditEntry.changeCells(cy.get('@entry')).texts().should('deep.eq', ['readonly', 'false', 'true']);
            AuditEntry.action(cy.get('@entry')).should('have.text', 'domain.readonly');
            AuditEntry.audience(cy.get('@entry')).should('have.text', 'Domain owners');
        });

        it('filters by correlation ID, entered or followed from an entry', () => {
            makeReadonly();
            failLogin();
            cy.loginViaApi(USERS.root, PATHS.manage.audit);
            AuditLogPage.verify();

            // Narrow the log down to the domain entry, and follow its correlation ID
            ListFilter.enter('action', 'domain.');
            AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Changed domain read-only status']);
            AuditEntryList.entries(AuditLogPage.list).as('entry');
            AuditEntry.toggle(cy.get('@entry')).click();
            AuditEntry.correlation(cy.get('@entry')).invoke('text').then(text => {
                const id = text.trim();
                AuditEntry.correlationLink(cy.get('@entry'))
                    .should('have.attr', 'href', `/en/manage/audit?correlationId=${id}`)
                    .click();

                // The correlation ID replaces the filter, and leaves the URL
                cy.isAt(PATHS.manage.audit);
                ListFilter.tags().should('have.length', 1).and('contain.text', 'Correlation ID').and('contain.text', id);
                AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Changed domain read-only status']);

                // Enter it by hand, as pasted with whitespace around, an invalid one being refused
                ListFilter.clear();
                AuditEntryList.messages(AuditLogPage.list).should('have.length', 4);
                ListFilter.open('correlationId');
                ListFilter.dialogTitle().should('have.text', 'Correlation ID');
                ListFilter.inputValue().type('not-a-uuid');
                ListFilter.inputValue().should('have.class', 'is-invalid');
                ListFilter.btnApply().should('be.disabled');
                ListFilter.inputValue().clear().type(`  ${id} {enter}`);
                ListFilter.dialog().should('not.exist');
                ListFilter.tag('correlationId').find('.filter-tag-value').should('have.text', id);
                AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Changed domain read-only status']);
            });
        });

        it('is narrowed down by the user properties\' links', () => {
            failLogin();
            cy.loginViaApi(USERS.root, PATHS.manage.users.id(USERS.king.id).props);

            // The latest entries about King, with links to all those about him and to his own actions
            cy.get('#user-activity h2').should('have.text', 'Activity about user');
            cy.get('#user-activity-about').should('have.text', 'About user');
            cy.get('#user-activity-by').should('have.text', 'By user');
            AuditEntryList.messages('#user-activity').should('deep.eq', ['Failed to sign in']);

            // The whole log about King
            cy.get('#user-activity-about').click();
            cy.isAt(PATHS.manage.audit, {ignoreQuery: true});
            AuditLogPage.verify();
            ListFilter.tags().should('have.length', 1).and('contain.text', USERS.king.id);
            ListFilter.criterion('objectType').should('not.exist');
            AuditEntryList.messages(AuditLogPage.list).should('deep.eq', ['Failed to sign in']);

            // Removing the narrowing down shows everything
            AuditLogPage.queryTagRemove().click();
            ListFilter.tags().should('not.exist');
            AuditEntryList.messages(AuditLogPage.list).should('have.length', 2);

            // Clearing the filter removes the narrowing down, too
            cy.go('back');
            AuditLogPage.queryTags().should('have.length', 1);
            ListFilter.pick('outcome', 'failed');
            ListFilter.tags().should('have.length', 2);
            ListFilter.clear();
            ListFilter.tags().should('not.exist');
            cy.isAt(PATHS.manage.audit);
            AuditEntryList.messages(AuditLogPage.list).should('have.length', 2);
        });
    });

    context('domain activity', () => {

        it('redirects owner to login and back', () =>
            cy.verifyRedirectsAfterLogin(domainPath.audit, USERS.ace));

        it('redirects moderator to login and to Domain Manager', () =>
            cy.verifyRedirectsAfterLogin(domainPath.audit, USERS.king, PATHS.manage.domains));

        it('is shown to an owner on the domain properties, and in full', () => {
            makeReadonly();
            cy.loginViaApi(USERS.ace, domainPath.props);
            AuditEntryList.messages('#domain-activity').should('deep.eq', ['Changed domain read-only status']);

            // The domain's own entries never name an IP
            AuditEntryList.toggles('#domain-activity').click();
            AuditEntryList.ips('#domain-activity').should('not.exist');

            cy.get('#domain-activity-all').click();
            cy.isAt(domainPath.audit);
            cy.hasTitle('Activity');
            DomainAuditPage.verify();
            AuditEntryList.messages(DomainAuditPage.list).should('deep.eq', ['Changed domain read-only status']);
        });

        it('links to the page an entry is about while it exists', () => {
            // Ace locks the home page, then deletes the comments page
            cy.loginViaApi(USERS.ace);
            cy.request('PUT', `/api/domain-pages/${DOMAIN_PAGES.home.id}`, {path: DOMAIN_PAGES.home.path, title: 'Home', isReadonly: true})
                .its('status').should('eq', 204);
            cy.request('DELETE', `/api/domain-pages/${DOMAIN_PAGES.comments.id}`).its('status').should('eq', 204);

            cy.visit(domainPath.audit);
            DomainAuditPage.verify();
            AuditEntryList.messages(DomainAuditPage.list).should('deep.eq', ['Deleted page with 1 comments', 'Updated page']);
            AuditEntryList.entries(DomainAuditPage.list).as('entries');

            // The deleted page has nothing to link to
            cy.get('@entries').eq(0).as('deleted');
            AuditEntry.objectLink(cy.get('@deleted')).should('not.exist');

            // The locked one does
            cy.get('@entries').eq(1).as('locked');
            AuditEntry.objectLink(cy.get('@locked')).should('have.text', DOMAINS.localhost.host + DOMAIN_PAGES.home.path)
                .and('have.attr', 'href', `${domainPath.pages}/${DOMAIN_PAGES.home.id}`);
            AuditEntry.toggle(cy.get('@locked')).click();
            AuditEntry.changeCells(cy.get('@locked')).texts().should('deep.eq', ['isReadonly', 'false', 'true']);
            AuditEntry.action(cy.get('@locked')).should('have.text', 'page.update');
        });

        it('is not shown to a moderator', () => {
            cy.loginViaApi(USERS.king, domainPath.props);
            cy.get('app-domain-properties h2').should('contain.text', 'Properties');
            cy.get('#domain-activity').should('not.exist');
        });
    });

    context('profile', () => {

        it('shows the user\'s own sign-ins and failed attempts', () => {
            failLogin();
            cy.loginViaApi(USERS.king, PATHS.manage.account.profile);
            AuditEntryList.messages('#profile-security').should('deep.eq', ['Signed in', 'Failed to sign in']);
            AuditEntryList.outcomes('#profile-security').should('have.text', 'Failed');
        });
    });
});
