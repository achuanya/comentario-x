import { PATHS } from '../../support/cy-utils';

context('Page Not Found', () => {

    const pagePath = '/en/no/such/page';

    beforeEach(() => {
        cy.visit(pagePath);
        cy.isAt(pagePath);
        cy.hasTitle('Page Not Found');
    });

    it('has all necessary controls', () => {
        cy.get('app-page-not-found').as('page');
        cy.get('@page').find('h1').should('have.text', 'Page Not Found').and('be.visible');
        cy.get('@page').contains('p', '404').should('be.visible');
        cy.get('@page').contains('p', 'Weird, there\'s nothing useful at this address.').should('be.visible');

        // The button leads to the home page
        cy.get('@page').contains('a', 'Home page').should('be.visible').click();
        cy.isAt(PATHS.home);
        cy.hasTitle();
    });
});
