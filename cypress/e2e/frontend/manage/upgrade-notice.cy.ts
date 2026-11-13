import { PATHS, USERS, Util } from '../../../support/cy-utils';

context('Upgrade notice', () => {

    const releaseUrl = 'https://yktoo.com/en/software/comentario';

    /** Wait for the version data to arrive, so that a missing notice means something. */
    const interceptVersions = () => cy.intercept('GET', '/api/config/versions').as('getVersions');

    const notice = () => cy.get('app-notice-outlet[data-placement="global"] app-notice[data-notice-key="server-upgrade-available"]');

    beforeEach(cy.backendReset);

    it('is not shown to a superuser when there is no upgrade', () => {
        interceptVersions();
        cy.loginViaApi(USERS.root, PATHS.manage.dashboard);
        cy.wait('@getVersions').its('response.body.isUpgradable').should('be.false');
        cy.noNotice('global');
    });

    it('is not shown to a domain owner, who gets no upgrade data', () => {
        cy.backendUpdateLatestRelease('v2.89 BooBuster', 'v2.89', releaseUrl);
        interceptVersions();
        cy.loginViaApi(USERS.ace, PATHS.manage.dashboard);
        cy.wait('@getVersions').its('response.body').should('not.have.any.keys', 'isUpgradable', 'latestRelease');
        cy.noNotice('global');
    });

    it('is not shown to a user owning no domains, who gets no version data', () => {
        cy.backendUpdateLatestRelease('v2.89 BooBuster', 'v2.89', releaseUrl);
        interceptVersions();
        cy.loginViaApi(USERS.commenterOne, PATHS.manage.dashboard);
        cy.get('app-dashboard').should('be.visible');
        cy.noNotice('global');
        cy.get('@getVersions.all').should('have.length', 0);
    });

    context('with an upgrade available', () => {

        beforeEach(() => cy.backendUpdateLatestRelease('v2.89 BooBuster', 'v2.89', releaseUrl));

        it('is shown to a superuser across pages', () => {
            cy.loginViaApi(USERS.root, PATHS.manage.dashboard);

            // Check the notice's content
            notice().should('be.visible').as('notice');
            cy.get('@notice').find('.notice-title').should('have.text', 'Upgrade available');
            cy.get('@notice').find('.notice-body')
                .should('contain.text', 'A new Comentario release v2.89 BooBuster is available (you have 1.2.3).')
                .find('strong').should('have.text', 'v2.89 BooBuster');
            cy.get('@notice').texts('.notice-actions button').should('arrayMatch', ['Release details', 'View instance configuration']);
            cy.get('@notice').contains('.notice-actions button', 'Release details').should('have.class', 'btn-primary');

            // The notice is sticky: it stays after navigating elsewhere
            cy.sidebarClick('Domains', PATHS.manage.domains._);
            notice().should('be.visible');
        });

        it('opens the release page', () => {
            cy.loginViaApi(USERS.root, PATHS.manage.dashboard, Util.stubWinOpen);
            notice().contains('button', 'Release details').click();
            cy.get('@winOpen').should('have.been.calledOnceWith', releaseUrl, '_blank', 'noopener,noreferrer');
            cy.isAt(PATHS.manage.dashboard);
            notice().should('be.visible');
        });

        it('leads to the instance configuration', () => {
            cy.loginViaApi(USERS.root, PATHS.manage.dashboard);
            notice().contains('button', 'View instance configuration').click();
            cy.isAt(PATHS.manage.config.static);
            cy.get('app-static-config #staticConfigItems').ddItem('Comentario version')
                .should('contain.text', 'Upgrade available: v2.89 BooBuster');

            // The notice stays, without the action leading where the user already is
            notice().should('be.visible');
            notice().texts('.notice-actions button').should('arrayMatch', ['Release details']);
        });

        it('stays dismissed until a newer release comes out', () => {
            cy.loginViaApi(USERS.root, PATHS.manage.dashboard);

            // Dismiss the notice
            notice().find('button.btn-close').click();
            notice().should('not.exist');

            // It's gone for good, also after a reload
            interceptVersions();
            cy.reload();
            cy.wait('@getVersions').its('response.body.isUpgradable').should('be.true');
            cy.noNotice('global');

            // A newer release brings it back
            cy.backendUpdateLatestRelease('v2.90 Ghostbuster', 'v2.90', releaseUrl);
            cy.reload();
            notice().should('be.visible').find('.notice-body')
                .should('contain.text', 'A new Comentario release v2.90 Ghostbuster is available (you have 1.2.3).');
        });

        it('is not carried over to a domain owner logging in after a superuser', () => {
            cy.loginViaApi(USERS.root, PATHS.manage.dashboard);
            notice().should('be.visible');
            cy.logout();

            // Log in again without reloading the app
            cy.get('#login-nav-button').click();
            cy.isAt(PATHS.auth.login);
            cy.login(USERS.ace, {goTo: false});
            cy.get('app-dashboard').should('be.visible');
            cy.noNotice('global');
        });
    });
});
