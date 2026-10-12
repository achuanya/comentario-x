import { DOMAINS, PATHS, USERS } from '../../../support/cy-utils';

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

    /** Return the messages of the entries in the given list, retrying until the assertion that follows holds. */
    const messages = (list: string) => cy.get(list).texts('.audit-entry-message');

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
            cy.get('app-audit-log h1').should('have.text', 'Audit log');

            // Newest first
            messages('#audit-log').should('deep.eq', ['Signed in', 'Failed to sign in', 'Changed domain read-only status', 'Signed in']);

            // Filter by outcome
            cy.get('#filterCriterion').select('Outcome');
            cy.get('#filterValue').select('Failed');
            cy.get('#filterAdd').click();
            cy.get('#audit-filters .audit-filter').should('have.length', 1).and('contain.text', 'Outcome').and('contain.text', 'Failed');
            messages('#audit-log').should('deep.eq', ['Failed to sign in']);
            cy.get('#audit-log .audit-entry-outcome').should('have.text', 'Failed');
            cy.get('#audit-filters .audit-filter button').click();
            cy.get('#audit-filters').should('not.exist');

            // Filter by action, an invalid one being marked as such and not added
            cy.get('#filterCriterion').select('Action');
            cy.get('#filterValue').type('domain_');
            cy.get('#filterValue').should('have.class', 'is-invalid');
            cy.get('#filterAdd').should('be.disabled');
            cy.get('#filterValue').clear().type('domain.{enter}');
            cy.get('#filterValue').should('have.value', '').and('not.have.class', 'is-invalid');
            cy.get('#audit-filters .audit-filter').should('have.length', 1).and('contain.text', 'domain.');
            messages('#audit-log').should('deep.eq', ['Changed domain read-only status']);

            // Expand the entry
            cy.get('#audit-log .audit-entry').as('entry')
                .find('.audit-entry-actor a').should('have.text', `${USERS.ace.name} <${USERS.ace.email}>`)
                .and('have.attr', 'href', `/en/manage/users/${USERS.ace.id}`);
            cy.get('@entry').find('.audit-entry-object a').should('have.text', DOMAINS.localhost.host)
                .and('have.attr', 'href', domainPath.props);
            cy.get('@entry').find('.audit-entry-details').should('not.exist');
            cy.get('@entry').find('.audit-entry-toggle').click();
            cy.get('@entry').find('.audit-entry-changes tbody td').texts().should('deep.eq', ['readonly', 'false', 'true']);
            cy.get('@entry').find('.audit-entry-action').should('have.text', 'domain.readonly');
            cy.get('@entry').find('.audit-entry-audience').should('have.text', 'Domain owners');
        });

        it('is narrowed down by the user properties\' links', () => {
            failLogin();
            cy.loginViaApi(USERS.root, PATHS.manage.users.id(USERS.king.id).props);

            // The latest entries about King
            messages('#user-activity').should('deep.eq', ['Failed to sign in']);

            // The whole log about King
            cy.get('#user-activity-all').click();
            cy.isAt(PATHS.manage.audit, {ignoreQuery: true});
            cy.get('#audit-filters .audit-filter').should('have.length', 1).and('contain.text', USERS.king.id);
            cy.get('#filterCriterion option[value="objectType"]').should('not.exist');
            messages('#audit-log').should('deep.eq', ['Failed to sign in']);

            // Removing the narrowing down shows everything
            cy.get('#audit-filters a').click();
            cy.get('#audit-filters').should('not.exist');
            messages('#audit-log').should('have.length', 2);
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
            messages('#domain-activity').should('deep.eq', ['Changed domain read-only status']);

            // The domain's own entries never name an IP
            cy.get('#domain-activity .audit-entry-toggle').click();
            cy.get('#domain-activity .audit-entry-ip').should('not.exist');

            cy.get('#domain-activity-all').click();
            cy.isAt(domainPath.audit);
            cy.get('app-domain-audit h1').should('have.text', 'Activity');
            messages('#domain-audit').should('deep.eq', ['Changed domain read-only status']);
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
            messages('#profile-security').should('deep.eq', ['Signed in', 'Failed to sign in']);
            cy.get('#profile-security .audit-entry-outcome').should('have.text', 'Failed');
        });
    });
});
