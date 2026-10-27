import { DOMAINS, PATHS, USERS } from '../../../../support/cy-utils';

context('Domain Attributes Edit page', () => {

    const pagePath  = PATHS.manage.domains.id(DOMAINS.localhost.id).attrs;
    const propsPath = PATHS.manage.domains.id(DOMAINS.localhost.id).props;

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        it('redirects superuser to login and back', () =>
            cy.verifyRedirectsAfterLogin(pagePath, USERS.root));

        it('redirects owner user to login and to Dashboard', () =>
            cy.verifyRedirectsAfterLogin(pagePath, USERS.ace, PATHS.manage.dashboard));
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(pagePath, USERS.root));

    it('lets superuser edit attributes', () => {
        cy.backendUpdateDomainAttrs(DOMAINS.localhost.id, {alpha: 'one', beta: 'two'});
        cy.loginViaApi(USERS.root, pagePath);
        cy.hasTitle('Edit domain attributes');
        cy.get('app-domain-attrs-edit').as('page');

        // Heading and warning
        cy.get('@page').find('h1').should('have.text', 'Edit domain attributes');
        cy.get('@page').find('app-domain-badge').should('have.text', DOMAINS.localhost.host);
        cy.get('@page').find('#attrs-edit-warning').should('be.visible');

        // Change one, remove another, and add a third one
        cy.get('@page').find('.attr-row').as('rows').should('have.length', 2);
        cy.get('@rows').eq(0).find('.attr-value').setValue('uno');
        cy.get('@rows').eq(1).find('.attr-remove').click();
        cy.get('@page').contains('button', 'Add attribute').click();
        cy.get('@page').find('.attr-row').eq(2).as('newRow');
        cy.get('@newRow').find('input.attr-key').setValue('gamma');
        cy.get('@newRow').find('.attr-value').setValue('three');

        // Save the changes and land back on the properties, which show the result
        cy.get('@page').contains('.form-footer button', 'Save').click();
        cy.isAt(propsPath);
        cy.get('app-attribute-table').contains('button', 'Attributes').click();
        cy.get('app-attribute-table .detail-table').dlTexts().should('matrixMatch', [
            ['alpha', 'uno'],
            ['gamma', 'three'],
        ]);
    });
});
