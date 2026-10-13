/**
 * Page object for a list filter: the "Filter" dropdown, the dialog it opens for a criterion's value, and the tags
 * showing the criteria set.
 */
export class ListFilter {

    /** "Filter" dropdown, with the item clearing the filter and the criteria it offers. */
    static readonly btnDropdown = () => cy.get('#filterDropdown');
    static readonly btnClear    = () => cy.get('#filterClear');
    static readonly criteria    = () => cy.get('.filter-criterion');
    static readonly criterion   = (name: string) => cy.get(`.filter-criterion[data-criterion="${name}"]`);

    /** Value dialog. Options are offered by 'select' criteria, the value input and Apply by the rest. */
    static readonly dialog      = () => cy.get('ngb-modal-window');
    static readonly dialogTitle = () => this.dialog().find('.modal-title');
    static readonly options     = () => this.dialog().find('.filter-option');
    static readonly option      = (value: string) => this.dialog().find(`.filter-option[data-value="${value}"]`);
    static readonly inputValue  = () => this.dialog().find('#filterValue');
    static readonly btnApply    = () => this.dialog().find('#filterApply');

    /** Tags of the criteria set, along with any tags of the page's own. */
    static readonly tagsHost = () => cy.get('app-filter-tags');
    static readonly tags     = () => this.tagsHost().find('.filter-tag');
    static readonly tag      = (name: string) => this.tagsHost().find(`.filter-tag[data-criterion="${name}"]`);

    /**
     * Open the value dialog of the given criterion.
     * @param name Name of the criterion.
     */
    static open(name: string) {
        this.btnDropdown().click();
        this.criterion(name).click();
        this.dialog().should('be.visible');
    }

    /**
     * Clear the filter.
     */
    static clear() {
        this.btnDropdown().click();
        this.btnClear().click();
    }

    /**
     * Pick an option of the given 'select' criterion.
     * @param name Name of the criterion.
     * @param value Value of the option to pick.
     */
    static pick(name: string, value: string) {
        this.open(name);
        this.option(value).click();
        this.dialog().should('not.exist');
    }

    /**
     * Enter a value of the given criterion, and apply it.
     * @param name Name of the criterion.
     * @param value Value to enter.
     */
    static enter(name: string, value: string) {
        this.open(name);
        this.inputValue().type(value);
        this.btnApply().click();
        this.dialog().should('not.exist');
    }
}
