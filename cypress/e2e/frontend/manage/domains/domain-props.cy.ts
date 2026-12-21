import { DomainConfigKey, DOMAINS, PATHS, REGEXES, TEST_PATHS, UI_LANGUAGES, USERS, Util } from '../../../../support/cy-utils';

context('Domain Properties page', () => {

    const baseUrl = Cypress.config().baseUrl;
    const localhostPagePath = PATHS.manage.domains.id(DOMAINS.localhost.id).props;

    const makeAliases = (host: string, installSection: boolean, buttons: boolean, sso: boolean) => {
        cy.get('app-domain-properties').as('domainProps');

        // Heading
        cy.contains('h1', 'Domain').should('be.visible');
        cy.get('@domainProps').find('header app-domain-badge').should('have.text', host);

        // Install section
        if (installSection) {
            cy.get('@domainProps').contains('h2', 'Installation').should('be.visible').and('have.text', 'Installation');
            cy.get('@domainProps').find('#installSnippet').as('installSnippet').should('be.visible');
        } else {
            cy.get('@domainProps').contains('h2', 'Installation').should('not.exist');
            cy.get('@domainProps').find('#installSnippet').should('not.exist');
        }

        // Buttons
        if (buttons) {
            cy.get('@domainProps').contains('a', 'Edit settings').as('btnEditSettings').should('be.visible').and('not.have.class', 'disabled');
            cy.get('@domainProps').contains('a', 'Webhooks')     .as('btnWebhooks')    .should('be.visible').and('not.have.class', 'disabled');
            cy.get('@domainProps').contains('a', 'SSO secret')   .as('btnSSOSecret')   .should('be.visible').and(sso ? 'not.have.class' : 'have.class', 'disabled');
        }
    };

    const checkEditButtons = (domainId: string, sso: boolean, attrs: boolean) => {
        // Click on "Edit settings" and land on the edit page
        cy.contains('app-domain-detail a', 'Edit settings').click();
        cy.isAt(PATHS.manage.domains.id(domainId).edit);

        // Click on Cancel and go back
        cy.contains('app-domain-edit form a', 'Cancel').click();
        cy.isAt(PATHS.manage.domains.id(domainId).props);

        // "Edit attributes" is only there for a superuser, and lands on the attribute edit page
        if (attrs) {
            cy.contains('app-domain-detail a', 'Edit attributes').click();
            cy.isAt(PATHS.manage.domains.id(domainId).attrs);
            cy.contains('app-domain-attrs-edit form a', 'Cancel').click();
            cy.isAt(PATHS.manage.domains.id(domainId).props);
        } else {
            cy.contains('app-domain-detail a', 'Edit attributes').should('not.exist');
        }

        // Click on "Webhooks" and land on the webhook list
        cy.contains('app-domain-detail a', 'Webhooks').click();
        cy.isAt(PATHS.manage.domains.id(domainId).webhooks);

        // Navigate back to the properties
        cy.go('back');
        cy.isAt(PATHS.manage.domains.id(domainId).props);

        if (sso) {
            // Click on "SSO secret" and land on the SSO secret page
            cy.contains('app-domain-detail a', 'SSO secret').click();
            cy.isAt(PATHS.manage.domains.id(domainId).sso);
        }
    };

    const checkAllProperties = (user: Cypress.User) => {
        cy.contains('h2', 'Properties').should('be.visible');
        cy.get('@domainProps').find('#domainDetailTable').dlTexts().should('matrixMatch', [
            ['ID',                                                      DOMAINS.localhost.id],
            ['Host',                                                    DOMAINS.localhost.host],
            ['Website name',                                            DOMAINS.localhost.name],
            ['Read-only',                                               'No'],
            ['Default comment sort',                                    'Oldest first'],
            ['Authentication'],
                ['Require a CAPTCHA for commenter registration',        'Yes'],
                ['Require a CAPTCHA for unregistered comments',         'Yes'],
                ['Show login dialog for unauthenticated users',         'Yes'],
                ['Require a name for unregistered commenters',          'No'],
                ['Enable commenter registration via external provider', 'Yes'],
                ['Enable local commenter registration',                 'Yes'],
                ['Enable commenter registration via SSO',               'Yes'],
            ['Comments'],
                ['Allow moderators to set custom name',                 'No'],
                ['Allow comment authors to delete comments',            'Yes'],
                ['Allow moderators to delete comments',                 'Yes'],
                ['Allow comment authors to edit comments',              'Yes'],
                ['Allow moderators to edit comments',                   'Yes'],
                ['Enable voting on comments',                           'Yes'],
                ['Enable comment RSS feeds',                            'Yes'],
                ['Show deleted comments',                               'Yes'],
                ['Maximum comment text length',                         '4,096'],
            ['Markdown'],
                ['Enable images in comments',                           'Yes'],
                ['Enable links in comments',                            'Yes'],
                ['Enable spoilers in comments',                         'Yes'],
                ['Enable tables in comments',                           'Yes'],
            ['Miscellaneous'],
                ['Allowed origins for embedded Comentario',             '$'],
                ['Privacy Policy URL',                                  ''],
                ['Terms of Service URL',                                ''],
            ['Authentication methods',
                [
                    'Commenting without registration',
                    'Local (password-based)',
                    'Apple',
                    'Facebook',
                    'GitHub',
                    'GitLab',
                    'Google',
                    'X (Twitter)',
                    'Non-interactive Single Sign-On',
                        `via ${baseUrl}/api/e2e/oauth/${DOMAINS.localhost.id}/sso/noninteractive`,
                ],
            ],
            ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
            ['Require moderator approval on comment, if', 'Author is unregistered'],
            ['Email moderators',                          'For comments pending moderation'],
            ['Created',                                   REGEXES.datetime],
            ['Number of comments',                        '38'],
            ['Number of views',                           '5'],
            ['Comment RSS feed',                          null], // Checked separately below
        ]);

        // Verify the RSS link
        cy.get('@domainProps').ddItem('Comment RSS feed').verifyRssLink(DOMAINS.localhost.id, user.id);
    };

    const checkNoAttributes = () => cy.get('@domainProps').find('app-attribute-table').should('not.exist');

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('unauthenticated user', () => {

        [
            {name: 'superuser',  user: USERS.root,         dest: 'back'},
            {name: 'owner',      user: USERS.ace,          dest: 'back'},
            {name: 'moderator',  user: USERS.king,         dest: 'back'},
            {name: 'commenter',  user: USERS.commenterTwo, dest: 'back'},
            {name: 'non-domain', user: USERS.commenterOne, dest: 'to Domain Manager', redir: PATHS.manage.domains},
        ]
            .forEach(test =>
                it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                    cy.verifyRedirectsAfterLogin(localhostPagePath, test.user, test.redir)));
    });

    it('stays on the page after reload', () =>
        cy.verifyStayOnReload(localhostPagePath, USERS.commenterTwo));

    it('shows properties for readonly user', () => {
        cy.loginViaApi(USERS.king, PATHS.manage.domains.id(DOMAINS.spirit.id).props);
        cy.hasTitle('Domain properties');
        makeAliases(DOMAINS.spirit.host, false, false, false);
        cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
            ['ID',                                                      DOMAINS.spirit.id],
            ['Host',                                                    DOMAINS.spirit.host],
            ['Website name',                                            DOMAINS.spirit.host], // No name, so the host is shown
            ['Read-only',                                               'No'],
            ['Default comment sort',                                    'Oldest first'],
            ['Authentication'],
                ['Require a CAPTCHA for commenter registration',        'Yes'],
                ['Require a CAPTCHA for unregistered comments',         'Yes'],
                ['Show login dialog for unauthenticated users',         'Yes'],
                ['Require a name for unregistered commenters',          'No'],
                ['Enable commenter registration via external provider', 'Yes'],
                ['Enable local commenter registration',                 'Yes'],
                ['Enable commenter registration via SSO',               'Yes'],
            ['Comments'],
                ['Allow moderators to set custom name',                 'No'],
                ['Allow comment authors to delete comments',            'Yes'],
                ['Allow moderators to delete comments',                 'Yes'],
                ['Allow comment authors to edit comments',              'Yes'],
                ['Allow moderators to edit comments',                   'Yes'],
                ['Enable voting on comments',                           'Yes'],
                ['Enable comment RSS feeds',                            'Yes'],
                ['Show deleted comments',                               'Yes'],
                ['Maximum comment text length',                         '1,024'],
            ['Markdown'],
                ['Enable images in comments',                           'Yes'],
                ['Enable links in comments',                            'Yes'],
                ['Enable spoilers in comments',                         'Yes'],
                ['Enable tables in comments',                           'Yes'],
            ['Miscellaneous'],
                ['Allowed origins for embedded Comentario',             '$,null'],
                ['Privacy Policy URL',                                  ''],
                ['Terms of Service URL',                                ''],
            ['Authentication methods',                                  ['Commenting without registration', 'Local (password-based)']],
            ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
            ['Comment RSS feed',                                        null],
        ]);
        checkNoAttributes();
    });

    it('shows properties for commenter user', () => {
        cy.loginViaApi(USERS.king, PATHS.manage.domains.id(DOMAINS.market.id).props);
        makeAliases(DOMAINS.market.host, false, false, false);
        cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
            ['ID',                                                      DOMAINS.market.id],
            ['Host',                                                    DOMAINS.market.host],
            ['Website name',                                            DOMAINS.market.name],
            ['Read-only',                                               'Yes'],
            ['Default comment sort',                                    'Most upvoted first'],
            ['Authentication'],
                ['Require a CAPTCHA for commenter registration',        'Yes'],
                ['Require a CAPTCHA for unregistered comments',         'Yes'],
                ['Show login dialog for unauthenticated users',         'Yes'],
                ['Require a name for unregistered commenters',          'No'],
                ['Enable commenter registration via external provider', 'Yes'],
                ['Enable local commenter registration',                 'Yes'],
                ['Enable commenter registration via SSO',               'Yes'],
            ['Comments'],
                ['Allow moderators to set custom name',                 'No'],
                ['Allow comment authors to delete comments',            'Yes'],
                ['Allow moderators to delete comments',                 'Yes'],
                ['Allow comment authors to edit comments',              'Yes'],
                ['Allow moderators to edit comments',                   'Yes'],
                ['Enable voting on comments',                           'Yes'],
                ['Enable comment RSS feeds',                            'Yes'],
                ['Show deleted comments',                               'Yes'],
                ['Maximum comment text length',                         '1,024'],
            ['Markdown'],
                ['Enable images in comments',                           'Yes'],
                ['Enable links in comments',                            'Yes'],
                ['Enable spoilers in comments',                         'Yes'],
                ['Enable tables in comments',                           'Yes'],
            ['Miscellaneous'],
                ['Allowed origins for embedded Comentario',             '$,null'],
                ['Privacy Policy URL',                                  ''],
                ['Terms of Service URL',                                ''],
            ['Authentication methods',                                  'Local (password-based)'],
            ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
            ['Comment RSS feed',                                        null], // Checked separately below
        ]);
        checkNoAttributes();

        // Verify the RSS link
        cy.get('@domainProps').ddItem('Comment RSS feed').verifyRssLink(DOMAINS.market.id, USERS.king.id);
    });

    it('shows properties for moderator user', () => {
        cy.loginViaApi(USERS.king, localhostPagePath);
        makeAliases(DOMAINS.localhost.host, false, false, false);
        cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
            ['ID',                                                      DOMAINS.localhost.id],
            ['Host',                                                    DOMAINS.localhost.host],
            ['Website name',                                            DOMAINS.localhost.name],
            ['Read-only',                                               'No'],
            ['Default comment sort',                                    'Oldest first'],
            ['Authentication'],
                ['Require a CAPTCHA for commenter registration',        'Yes'],
                ['Require a CAPTCHA for unregistered comments',         'Yes'],
                ['Show login dialog for unauthenticated users',         'Yes'],
                ['Require a name for unregistered commenters',          'No'],
                ['Enable commenter registration via external provider', 'Yes'],
                ['Enable local commenter registration',                 'Yes'],
                ['Enable commenter registration via SSO',               'Yes'],
            ['Comments'],
                ['Allow moderators to set custom name',                 'No'],
                ['Allow comment authors to delete comments',            'Yes'],
                ['Allow moderators to delete comments',                 'Yes'],
                ['Allow comment authors to edit comments',              'Yes'],
                ['Allow moderators to edit comments',                   'Yes'],
                ['Enable voting on comments',                           'Yes'],
                ['Enable comment RSS feeds',                            'Yes'],
                ['Show deleted comments',                               'Yes'],
                ['Maximum comment text length',                         '4,096'],
            ['Markdown'],
                ['Enable images in comments',                           'Yes'],
                ['Enable links in comments',                            'Yes'],
                ['Enable spoilers in comments',                         'Yes'],
                ['Enable tables in comments',                           'Yes'],
            ['Miscellaneous'],
                ['Allowed origins for embedded Comentario',             '$'],
                ['Privacy Policy URL',                                  ''],
                ['Terms of Service URL',                                ''],
            ['Authentication methods',
                [
                    'Commenting without registration',
                    'Local (password-based)',
                    'Apple',
                    'Facebook',
                    'GitHub',
                    'GitLab',
                    'Google',
                    'X (Twitter)',
                    'Non-interactive Single Sign-On',
                        `via ${baseUrl}/api/e2e/oauth/${DOMAINS.localhost.id}/sso/noninteractive`,
                ],
            ],
            ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
            ['Comment RSS feed',                                        null], // Checked separately below
        ]);
        checkNoAttributes();


        // Verify the RSS link
        cy.get('@domainProps').ddItem('Comment RSS feed').verifyRssLink(DOMAINS.localhost.id, USERS.king.id);
    });

    context('for owner user', () => {

        const checkSnippet = (opts: string) => {
            const html = `<script defer src="${baseUrl}/comentario.js"></script>\n` +
                `<comentario-comments${opts}></comentario-comments>`;

            // Check the HTML
            cy.get('@installSnippet').find('pre').should('have.text', html);

            // Test copying the snippet to the clipboard
            cy.get('@installSnippet').contains('button', 'Copy').click();
            cy.get('@writeText').should('be.calledWithExactly', html);
        };

        it('shows install snippet', () => {
            cy.loginViaApi(USERS.ace, localhostPagePath, Util.stubWriteText);
            makeAliases(DOMAINS.localhost.host, true, true, true);

            // No options visible by default
            cy.get('#installSnippetOptions').should('not.be.visible');

            // Check the default snippet
            checkSnippet('');

            // Expand options
            cy.get('@installSnippet').contains('button', 'Options').click();
            cy.get('#installSnippetOptions').should('be.visible');

            // Check option defaults
            cy.get('#optAutoInit')             .as('optAutoInit')             .should('be.visible').and('be.checked');
            cy.get('#optAutoNonInteractiveSso').as('optAutoNonInteractiveSso').should('be.visible').and('not.be.checked');
            cy.get('#optLiveUpdate')           .as('optLiveUpdate')           .should('be.visible').and('be.checked');
            cy.get('#optNoFonts')              .as('optNoFonts')              .should('be.visible').and('not.be.checked');
            cy.get('#optNoCss')                .as('optNoCss')                .should('be.visible').and('not.be.checked');
            cy.get('#optLang')                 .as('optLang')                 .should('be.visible').and('have.value', '').and('be.enabled');
            cy.get('#optCssOverride')          .as('optCssOverride')          .should('be.visible').and('have.value', '').and('be.enabled');
            cy.get('#optMaxCommentHeight')     .as('optMaxCommentHeight')     .should('be.visible').and('have.value', '300');
            cy.get('#optMaxLevel')             .as('optMaxLevel')             .should('be.visible').and('have.value', '10');
            cy.get('#optPageId')               .as('optPageId')               .should('be.visible').and('have.value', '');
            cy.get('#optTheme')                .as('optTheme')                .should('be.visible').and('have.value', '');

            // Change options
            // -- auto-init
            cy.get('@optAutoInit').clickLabel().should('not.be.checked');
            checkSnippet(' auto-init="false"');
            cy.get('@optAutoInit').clickLabel();
            checkSnippet('');
            // -- auto-non-interactive-sso
            cy.get('@optAutoNonInteractiveSso').clickLabel().should('be.checked');
            checkSnippet(' auto-non-interactive-sso="true"');
            cy.get('@optAutoNonInteractiveSso').clickLabel();
            checkSnippet('');
            // -- live-update
            cy.get('@optLiveUpdate').clickLabel().should('not.be.checked');
            checkSnippet(' live-update="false"');
            cy.get('@optLiveUpdate').clickLabel();
            checkSnippet('');
            // -- no-fonts
            cy.get('@optNoFonts').clickLabel().should('be.checked');
            checkSnippet(' no-fonts="true"');
            cy.get('@optNoFonts').clickLabel();
            checkSnippet('');
            // -- no-css
            cy.get('@optNoCss').clickLabel().should('be.checked');
            cy.get('@optCssOverride').should('be.disabled');
            checkSnippet(' css-override="false"');
            cy.get('@optNoCss').clickLabel();
            cy.get('@optCssOverride').should('be.enabled');
            checkSnippet('');
            // -- lang
            cy.get('@optLang').texts('option').should('arrayMatch', ['(default)', ...Object.values(UI_LANGUAGES)]);
            Object.keys(UI_LANGUAGES)
                .forEach((lang, idx) => {
                    cy.get('@optLang').select(idx+1);
                    checkSnippet(` lang="${lang}"`);
                });
            cy.get('@optLang').select(0);
            checkSnippet('');
            // -- css-override
            cy.get('@optCssOverride').setValue('https://example.com/test.css');
            checkSnippet(' css-override="https://example.com/test.css"');
            cy.get('@optCssOverride').clear();
            checkSnippet('');
            // -- max-comment-height
            cy.get('@optMaxCommentHeight').setValue('600');
            checkSnippet(' max-comment-height="600px"');
            cy.get('@optMaxCommentHeight').setValue('0');
            checkSnippet(' max-comment-height="0px"');
            cy.get('@optMaxCommentHeight').setValue('300');
            checkSnippet('');
            // -- max-level
            cy.get('@optMaxLevel').setValue('5');
            checkSnippet(' max-level="5"');
            cy.get('@optMaxLevel').setValue('10');
            checkSnippet('');
            // -- page-id
            cy.get('@optPageId').setValue('/test-page');
            checkSnippet(' page-id="/test-page"');
            cy.get('@optPageId').clear();
            checkSnippet('');
            // -- theme
            cy.get('@optTheme').texts('option').should('arrayMatch', ['(default)', 'Light', 'Dark']);
            cy.get('@optTheme').select(1);
            checkSnippet(' theme="light"');
            cy.get('@optTheme').select(2);
            checkSnippet(' theme="dark"');
            cy.get('@optTheme').select(0);
            checkSnippet('');

            // Multiple options as once
            cy.get('@optAutoInit').clickLabel();
            cy.get('@optAutoNonInteractiveSso').clickLabel();
            cy.get('@optLiveUpdate').clickLabel();
            cy.get('@optNoFonts').clickLabel();
            cy.get('@optLang').select('Nederlands (Dutch)');
            cy.get('@optCssOverride').setValue('https://whatever.org/x.css');
            cy.get('@optMaxCommentHeight').setValue('250');
            cy.get('@optMaxLevel').setValue('42');
            cy.get('@optPageId').setValue('/path/1');
            cy.get('@optTheme').select('Dark');
            checkSnippet(
                ' auto-init="false"' +
                ' auto-non-interactive-sso="true"' +
                ' live-update="false"' +
                ' no-fonts="true"' +
                ' lang="nl"' +
                ' css-override="https://whatever.org/x.css"' +
                ' max-comment-height="250px"' +
                ' max-level="42"' +
                ' page-id="/path/1"'+
                ' theme="dark"');
        });

        it('shows properties for SSO-enabled domain', () => {
            cy.loginViaApi(USERS.ace, localhostPagePath, Util.stubWriteText);
            makeAliases(DOMAINS.localhost.host, true, true, true);
            checkAllProperties(USERS.ace);
            checkNoAttributes();
            checkEditButtons(DOMAINS.localhost.id, true, false);
        });

        it('shows properties for non-SSO-enabled domain', () => {
            cy.loginViaApi(USERS.king, PATHS.manage.domains.id(DOMAINS.factor.id).props);
            makeAliases(DOMAINS.factor.host, true, true, false);
            checkNoAttributes();
            checkEditButtons(DOMAINS.factor.id, false, false);
        });
    });

    it('shows properties for superuser', () => {
        cy.loginViaApi(USERS.root, localhostPagePath);
        makeAliases(DOMAINS.localhost.host, false, true, true);
        checkAllProperties(USERS.root);

        // No attributes initially
        checkNoAttributes();

        // Check edit buttons
        checkEditButtons(DOMAINS.localhost.id, true, true);

        // Check attributes
        cy.backendUpdateDomainAttrs(DOMAINS.localhost.id, {hoho: 'xyz'});
        cy.visit(localhostPagePath);
        cy.get('@domainProps').find('app-attribute-table').as('attrs')
            .contains('button', 'Attributes').as('attrBtn');

        // Attributes are collapsed initially
        cy.get('@attrBtn').should('have.attr', 'aria-expanded', 'false');
        cy.get('@attrs').find('#attributes-container-1').should('not.be.visible');

        // Expand attributes
        cy.get('@attrBtn').click().should('have.attr', 'aria-expanded', 'true');
        cy.get('@attrs').find('#attributes-container-1').should('be.visible')
            .find('.detail-table').dlTexts()
            .should('matrixMatch', [['hoho', 'xyz']]);

        // Replace attributes and reload
        cy.backendUpdateDomainAttrs(DOMAINS.localhost.id, {hoho: '', subscriptionId: '1234567890', active: 'true'});
        cy.reload();
        cy.get('@attrBtn').click();
        cy.get('@attrs').find('#attributes-container-1').should('be.visible')
            .find('.detail-table').dlTexts()
            // Attributes must be sorted by key
            .should('matrixMatch', [
                ['active',         'true'],
                ['subscriptionId', '1234567890'],
            ]);

        // Clean all, disable RSS and reload: no attributes section anymore
        cy.backendUpdateDomainAttrs(DOMAINS.localhost.id, {subscriptionId: '', active: ''});
        cy.backendUpdateDomainConfig(DOMAINS.localhost.id, {[DomainConfigKey.enableRss]: false});
        cy.reload();
        checkNoAttributes();

        // No RSS widget either
        cy.get('@domainProps').ddItem('Comment RSS feed').should('have.text', 'Disabled for this domain');
    });

    it('only counts views while page view stats are enabled', () => {
        cy.loginViaApi(USERS.ace, localhostPagePath);
        cy.get('#domainDetailTable').ddItem('Number of views').should('have.text', '5');

        // Visit a page of the domain: the view gets counted
        cy.testSiteVisit(TEST_PATHS.home);
        cy.commentTree().should('have.length', 2);
        cy.visit(localhostPagePath);
        cy.get('#domainDetailTable').ddItem('Number of views').should('have.text', '6');

        // Disable page view stats and visit the page once again: the counter stays put
        cy.backendUpdatePageViewStats(false);
        cy.testSiteVisit(TEST_PATHS.home);
        cy.commentTree().should('have.length', 2);
        cy.visit(localhostPagePath);
        cy.get('#domainDetailTable').ddItem('Number of views').should('have.text', '6');
    });
});
