import { PATHS, USERS } from '../../../../support/cy-utils';

context('User Attributes Edit page', () => {

    const pagePathKing  = PATHS.manage.users.id(USERS.king.id).attrs;
    const propsPathKing = PATHS.manage.users.id(USERS.king.id).props;

    const makeAliases = () => {
        cy.get('app-user-attrs-edit').as('page');

        // Heading, owner and warning
        cy.get('@page').find('h1').should('have.text', 'Edit user attributes').and('be.visible');
        cy.get('@page').find('#attrs-owner').should('have.text', `${USERS.king.name} <${USERS.king.email}>`);
        cy.get('@page').find('#attrs-edit-warning').should('be.visible')
            .and('contain.text', 'Edited attributes are written as they are');

        // Form
        cy.get('@page').find('#attrEditForm').as('form');
        cy.get('@form').contains('.form-footer button', 'Save').as('btnSave');
    };

    /** Expand the attribute table on the properties page and return its rows. */
    const propsAttrs = () => {
        cy.get('app-attribute-table').contains('button', 'Attributes').click();
        return cy.get('app-attribute-table .detail-table').dlTexts();
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        it('redirects superuser to login and back', () =>
            cy.verifyRedirectsAfterLogin(pagePathKing, USERS.root));

        it('redirects regular user to login and to Dashboard', () =>
            cy.verifyRedirectsAfterLogin(pagePathKing, USERS.ace, PATHS.manage.dashboard));
    });

    it('stays on the page after reload', () => cy.verifyStayOnReload(pagePathKing, USERS.root));

    context('with attributes', () => {

        beforeEach(() => {
            cy.backendUpdateUserAttrs(USERS.king.id, {beta: 'two', alpha: 'one'});
            cy.loginViaApi(USERS.root, pagePathKing);
            cy.hasTitle('Edit user attributes');
            makeAliases();
            cy.get('@btnSave').should('be.disabled');
        });

        it('changes, removes and adds them', () => {
            // Existing attributes are listed with their values, sorted by key
            cy.get('@form').find('.attr-row').as('rows').should('have.length', 2);
            cy.get('@rows').find('.attr-key').texts().should('arrayMatch', ['alpha', 'beta']);
            cy.get('@rows').eq(0).find('.attr-value').should('have.value', 'one').setValue('uno');
            cy.get('@btnSave').should('be.enabled');

            // Remove one, restore it, and remove it again
            cy.get('@rows').eq(1).find('.attr-remove').click();
            cy.get('@rows').eq(1).should('have.class', 'attr-removed').find('.attr-value').should('be.disabled');
            cy.get('@rows').eq(1).find('.attr-remove').click();
            cy.get('@rows').eq(1).should('not.have.class', 'attr-removed').find('.attr-value').should('be.enabled');
            cy.get('@rows').eq(1).find('.attr-remove').click();

            // Add one, with an empty key first
            cy.get('@form').contains('button', 'Add attribute').click();
            cy.get('@form').find('.attr-row').should('have.length', 3).eq(2).as('newRow');
            cy.get('@newRow').find('input.attr-key').as('newKey').focus().blur().isInvalid();
            cy.get('@btnSave').should('be.disabled');

            // A key that's already used is invalid as well
            cy.get('@newKey').setValue('alpha').isInvalid('This key is already used.');
            cy.get('@newKey').setValue('gamma').isValid();
            cy.get('@newRow').find('.attr-value').setValue('three');

            // Save the changes and land back on the properties, which show the result
            cy.get('@btnSave').should('be.enabled').click();
            cy.isAt(propsPathKing);
            propsAttrs().should('matrixMatch', [
                ['alpha', 'uno'],
                ['gamma', 'three'],
            ]);
        });

        it('discards the changes on cancel', () => {
            cy.get('@form').find('.attr-row').eq(0).find('.attr-value').setValue('uno');
            cy.get('@form').contains('.form-footer a', 'Cancel').click();
            cy.isAt(propsPathKing);
            propsAttrs().should('matrixMatch', [
                ['alpha', 'one'],
                ['beta',  'two'],
            ]);
        });

        it('refuses changes based on outdated values', () => {
            // Someone else changes an attribute meanwhile
            cy.backendUpdateUserAttrs(USERS.king.id, {alpha: 'eins'});

            // Saving a change to it fails, and the page stays
            cy.get('@form').find('.attr-row').eq(0).find('.attr-value').setValue('uno');
            cy.get('@btnSave').click();
            cy.dismissNotice('attrs-changed', '(alpha)');
            cy.isAt(pagePathKing);

            // Nothing has been changed
            cy.visit(propsPathKing);
            propsAttrs().should('matrixMatch', [
                ['alpha', 'eins'],
                ['beta',  'two'],
            ]);
        });
    });

    it('adds the first attribute', () => {
        cy.loginViaApi(USERS.root, pagePathKing);
        makeAliases();
        cy.get('@form').find('app-no-data').should('be.visible');
        cy.get('@form').find('.attr-row').should('not.exist');
        cy.get('@form').contains('button', 'Add attribute').click();
        cy.get('@form').find('.attr-row input.attr-key').setValue('alpha');
        cy.get('@form').find('.attr-row .attr-value').setValue('one');
        cy.get('@btnSave').click();
        cy.isAt(propsPathKing);
        propsAttrs().should('matrixMatch', [['alpha', 'one']]);
    });
});
