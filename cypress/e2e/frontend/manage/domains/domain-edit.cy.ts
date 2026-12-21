import { ConfigKeyDomainDefaultsPrefix, DomainConfigItemDatatypes, DomainConfigKey, DOMAINS, PATHS, REGEXES, USERS } from '../../../../support/cy-utils';

context('Domain Edit page', () => {

    const makeAliases = (edit: boolean) => {
        cy.get('app-domain-edit').as('domainEdit');
        cy.get('@domainEdit').find('h1').should('have.text', edit ? 'Edit domain' : 'Create domain');
        cy.get('@domainEdit').contains('li[ngbnavitem]', 'General')       .as('tabGeneral');
        cy.get('@domainEdit').contains('li[ngbnavitem]', 'Authentication').as('tabAuth');
        cy.get('@domainEdit').contains('li[ngbnavitem]', 'Moderation')    .as('tabModeration');
        cy.get('@domainEdit').contains('li[ngbnavitem]', 'Extensions')    .as('tabExtensions');
        cy.get('@domainEdit').contains('.form-footer a', 'Cancel')        .as('btnCancel');
        cy.get('@domainEdit').find('.form-footer button[type=submit]')    .as('btnSubmit');
    };

    const makeGeneralAliases = () => {
        cy.get('@domainEdit').find('#scheme').as('scheme')
            .next().should('have.class', 'dropdown-menu').as('schemeMenu');
        cy.get('@domainEdit').find('#host')  .as('host');
        cy.get('@domainEdit').find('#name')  .as('name');
        // Default comment sort
        cy.get('@domainEdit').find('#sort-ta').as('sortTA');
        cy.get('@domainEdit').find('#sort-td').as('sortTD');
        cy.get('@domainEdit').find('#sort-sa').as('sortSA');
        cy.get('@domainEdit').find('#sort-sd').as('sortSD');
        // Config - Comments
        cy.get('@domainEdit').find('#comments_customName_moderator').as('cfgCommentsCustomNameModerator');
        cy.get('@domainEdit').find('#comments_deletion_author')     .as('cfgCommentsDeletionAuthor');
        cy.get('@domainEdit').find('#comments_deletion_moderator')  .as('cfgCommentsDeletionModerator');
        cy.get('@domainEdit').find('#comments_editing_author')      .as('cfgCommentsEditingAuthor');
        cy.get('@domainEdit').find('#comments_editing_moderator')   .as('cfgCommentsEditingModerator');
        cy.get('@domainEdit').find('#comments_enableVoting')        .as('cfgCommentsEnableVoting');
        cy.get('@domainEdit').find('#comments_rss_enabled')         .as('cfgCommentsEnableRss');
        cy.get('@domainEdit').find('#comments_showDeleted')         .as('cfgCommentsShowDeleted');
        cy.get('@domainEdit').find('#comments_text_maxLength')      .as('cfgCommentsTextMaxLength');
        // Config - Markdown
        cy.get('@domainEdit').find('#markdown_images_enabled')  .as('cfgMarkdownImagesEnabled');
        cy.get('@domainEdit').find('#markdown_links_enabled')   .as('cfgMarkdownLinksEnabled');
        cy.get('@domainEdit').find('#markdown_spoilers_enabled').as('cfgMarkdownSpoilersEnabled');
        cy.get('@domainEdit').find('#markdown_tables_enabled')  .as('cfgMarkdownTablesEnabled');
        // Config - Misc
        cy.get('@domainEdit').find('#embed_origins_allowed') .as('cfgEmbedOriginsAllowed');
        cy.get('@domainEdit').find('#legal_privacyPolicyUrl').as('cfgLegalPrivacyPolicyUrl');
        cy.get('@domainEdit').find('#legal_tosUrl')          .as('cfgLegalTosUrl');
    };

    const makeAuthAliases = (sso: boolean) => {
        // Options
        cy.get('@domainEdit').find('#login_showForUnauth')           .as('cfgLoginShowForUnauth');
        cy.get('@domainEdit').find('#login_unregistered_requireName').as('cfgUnregRequireName');
        cy.get('@domainEdit').find('#signup_enableFederated')        .as('cfgSignupEnableFederated');
        cy.get('@domainEdit').find('#signup_enableLocal')            .as('cfgSignupEnableLocal');
        cy.get('@domainEdit').find('#signup_enableSso')              .as('cfgSignupEnableSso');
        // Methods
        cy.get('@domainEdit').find('#auth-anonymous').as('authAnonymous');
        cy.get('@domainEdit').find('#auth-local')    .as('authLocal');
        cy.get('@domainEdit').find('#auth-apple')    .as('authApple');
        cy.get('@domainEdit').find('#auth-facebook') .as('authFacebook');
        cy.get('@domainEdit').find('#auth-github')   .as('authGithub');
        cy.get('@domainEdit').find('#auth-gitlab')   .as('authGitlab');
        cy.get('@domainEdit').find('#auth-google')   .as('authGoogle');
        cy.get('@domainEdit').find('#auth-twitter')  .as('authTwitter');
        cy.get('@domainEdit').find('#auth-sso')      .as('authSso');
        if (sso) {
            cy.get('@domainEdit').find('#sso-url')            .as('authSsoUrl');
            cy.get('@domainEdit').find('#sso-non-interactive').as('authSsoNonInt');
        }
    };

    const makeModerationAliases = () => {
        // Moderation policy
        cy.get('@domainEdit').find('#mod-anonymous')            .as('modAnonymous');
        cy.get('@domainEdit').find('#mod-authenticated')        .as('modAuthenticated');
        cy.get('@domainEdit').find('#mod-num-comments-on')      .as('modNumCommentsOn');
        cy.get('@domainEdit').find('#mod-user-age-days-on')     .as('modUserAgeDaysOn');
        cy.get('@domainEdit').find('#mod-links')                .as('modLinks');
        cy.get('@domainEdit').find('#mod-images')               .as('modImages');
        // Notify policy
        cy.get('@domainEdit').find('#mod-notify-policy-none')   .as('modNotifyPolicyNone');
        cy.get('@domainEdit').find('#mod-notify-policy-pending').as('modNotifyPolicyPending');
        cy.get('@domainEdit').find('#mod-notify-policy-all')    .as('modNotifyPolicyAll');
    };

    const makeExtensionsAliases = () => {
        cy.get('@domainEdit').find('#extension-akismet-enabled')             .as('extAkismetEnabled');
        cy.get('@domainEdit').find('#extension-apiLayer-spamChecker-enabled').as('extApiLayerEnabled');
        cy.get('@domainEdit').find('#extension-perspective-enabled')         .as('extPerspectiveEnabled');
        cy.get('@domainEdit').find('#extension-comentario-pow-enabled')      .as('extPowEnabled');
    };

    /** Check the activity state of all tabs. */
    const checkActiveTabs = (states: boolean[]) =>
        cy.get('@domainEdit').find('button[ngbnavlink]').hasClass('active').should('arrayMatch', states);

    /** Check the invalid state of all tabs. */
    const checkInvalidTabs = (states: boolean[]) =>
        cy.get('@domainEdit').find('button[ngbnavlink]').hasClass('is-invalid').should('arrayMatch', states);

    /** Select domain scheme using dropdown. General tab must be active and aliases created. */
    const selectScheme = (https: boolean) => {
        const scheme = https ? 'https://' : 'http://';
        cy.get('@schemeMenu').should('not.be.visible');
        cy.get('@scheme').click();
        cy.get('@schemeMenu').should('be.visible')
            .contains('button', scheme).click();
        cy.get('@schemeMenu').should('not.be.visible');
        cy.get('@scheme').should('have.text', scheme);
    };

    /** Check validations on all controls. */
    const checkValidations = (checkHost: boolean, ssoEnabled: boolean) => {
        // General
        // -- Scheme
        selectScheme(false);
        selectScheme(true);

        // -- Host. Only perform a basic validation here as it's extensively checked in a unit test
        if (checkHost) {
            cy.get('@host').isInvalid('Please enter a value.')
                .type('a').isValid()
                .type('$').isInvalid('Please enter a valid domain host.')
                .setValue('x'.repeat(260)).isInvalid('Value must not be longer than 259 characters.')
                .setValue('foo.bar').isValid();
        }

        // -- Name
        cy.get('@name').verifyTextInputValidation(0, 255, true)
            .setValue('   ').isInvalid('Please enter a value.')
            .setValue('Foo').isValid();

        // Authentication -> SSO
        cy.get('@tabAuth').click();
        makeAuthAliases(ssoEnabled);
        // Check if no SSO controls exist
        if (!ssoEnabled) {
            cy.get('@domainEdit').find('#sso-non-interactive').should('not.exist');
            cy.get('@domainEdit').find('#sso-url').should('not.exist');
            // Enable SSO, and controls appear
            cy.get('@domainEdit').find('#auth-sso').clickLabel();
        }
        cy.get('@domainEdit').find('#sso-non-interactive').should('be.visible');
        cy.get('@domainEdit').find('#sso-url').should('be.visible')
            .focus().blur() // Wasn't marked as touched while hidden
            .verifyUrlInputValidation(true, false /* Insecure allowed in e2e test */);
        cy.get('@domainEdit').find('#auth-sso').clickLabel();

        // Moderation
        cy.get('@tabModeration').click();
        makeModerationAliases();

        // -- Number of comments input
        cy.get('@domainEdit').find('#mod-num-comments').should('not.exist');
        cy.get('@modNumCommentsOn').clickLabel();
        cy.get('@domainEdit').find('#mod-num-comments').should('be.visible').and('have.value', '3')
            .focus().blur() // Wasn't marked as touched while hidden
            .verifyNumericInputValidation(1, 999, true);

        // -- Age in days input
        cy.get('@domainEdit').find('#mod-user-age-days').should('not.exist');
        cy.get('@modUserAgeDaysOn').clickLabel();
        cy.get('@domainEdit').find('#mod-user-age-days').should('be.visible').and('have.value', '7')
            .focus().blur() // Wasn't marked as touched while hidden
            .verifyNumericInputValidation(1, 999, true);

        // Check tab validation display. Initially all valid
        checkInvalidTabs([false, false, false, false]);

        // -- General
        cy.get('@tabGeneral').click();
        cy.get('@domainEdit').find('#name').setValue('x'.repeat(256));
        checkInvalidTabs([true, false, false, false]);

        // -- Auth
        cy.get('@tabAuth').click();
        cy.get('@domainEdit').find('#auth-sso').clickLabel();
        cy.get('@domainEdit').find('#sso-url').clear();
        checkInvalidTabs([true, true, false, false]);

        // -- Moderation
        cy.get('@tabModeration').click();
        cy.get('@domainEdit').find('#mod-user-age-days').clear();
        checkInvalidTabs([true, true, true, false]);
    };

    //------------------------------------------------------------------------------------------------------------------

    beforeEach(cy.backendReset);

    context('for creating new domain', () => {

        it('stays on the page after reload', () => cy.verifyStayOnReload(PATHS.manage.domains.create, USERS.ace));

        it('redirects user to login and back', () => cy.verifyRedirectsAfterLogin(PATHS.manage.domains.create, USERS.ace));

        context('follows global domain defaults', () => {

            /** All known domain params. */
            const params = Object.values(DomainConfigKey);

            /** Auth tab params (whose key starts with 'signup' / 'login' / 'captcha'). */
            const paramsAuth = params.filter(k => k.startsWith('signup.') || k.startsWith('login.') || k.startsWith('captcha.'));

            /** General tab params (those not in the Auth list). */
            const paramsGeneral = params.filter(k => !paramsAuth.includes(k));

            /** Object with every instance domain default set to false/1000/(empty URL)/$. */
            const allDefaultParams = params.reduce(
                (acc, k) => {
                    let v: any;
                    switch (DomainConfigItemDatatypes[k]) {
                        case 'bool':
                            v = false;
                            break;
                        case 'int':
                            v = 1000;
                            break;
                        case 'url':
                            v = '';
                            break;
                        default:
                            v = '$';
                    }
                    acc[ConfigKeyDomainDefaultsPrefix + k] = v;
                    return acc;
                },
                {} as any);

            const checkParamValues = (list: DomainConfigKey[], curKey: string) => {
                list.forEach(k =>
                    cy.get('@domainEdit').find(`#${k.replaceAll('.', '_')}`).should(el => {
                        switch (DomainConfigItemDatatypes[k]) {
                            case 'bool':
                                expect(el.is(':checked')).eq(k === curKey);
                                break;
                            case 'int':
                                expect(el.val()).eq(k === curKey ? '15987' : '1000');
                                break;
                            case 'url':
                                expect(el.val()).eq(k === curKey ? 'https://example.com/foo' : '');
                                break;
                            default:
                                expect(el.val()).eq(k === curKey ? 'foo' : '$');
                        }
                    }));
            };

            // Iterate every param
            params.forEach(key => {
                let newVal: any;
                switch (DomainConfigItemDatatypes[key]) {
                    case 'bool':
                        newVal = true;
                        break;
                    case 'int':
                        newVal = 15987;
                        break;
                    case 'url':
                        newVal = 'https://example.com/foo';
                        break;
                    default:
                        newVal = 'foo';
                }
                it(`when parameter ${key} is ${newVal}`, () => {
                    // Set the param in question globally to the new value, and every other to the default
                    cy.backendUpdateDynConfig({...allDefaultParams, [ConfigKeyDomainDefaultsPrefix + key]: newVal});

                    // Login and navigate to the Create domain page
                    cy.loginViaApi(USERS.ace, PATHS.manage.domains.create);
                    makeAliases(false);

                    // Check the General tab first (params whose key doesn't start with 'signup'
                    checkParamValues(paramsGeneral, key);

                    // Controls whose key starts with 'signup' reside on the Auth tab
                    cy.get('@tabAuth').click();
                    checkParamValues(paramsAuth, key);
                });
            });
        });

        context('for authenticated user', () => {

            beforeEach(() => {
                cy.loginViaApi(USERS.ace, PATHS.manage.domains.create);
                cy.hasTitle('Create domain');
                makeAliases(false);
                makeGeneralAliases(); // The General tab is already active
            });

            it('has all necessary controls', () => {
                // Check page content
                cy.get('@domainEdit').texts('li[ngbnavitem]')
                    .should('arrayMatch', ['General', 'Authentication' + '7', 'Moderation', 'Extensions']);
                cy.get('@btnCancel').should('be.visible');
                cy.get('@btnSubmit').should('be.visible').should('be.enabled').should('have.text', 'Create');

                // General
                checkActiveTabs([true, false, false, false]);
                cy.get('@scheme').should('be.visible').and('have.text', 'https://').and('be.enabled');
                cy.get('@host')  .should('be.visible').and('have.value', '').and('be.enabled');
                cy.get('@name')  .should('be.visible').and('have.value', '').and('be.enabled');
                cy.get('@sortTD').should('be.checked');
                // -- Config
                cy.get('@cfgCommentsCustomNameModerator').should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@cfgCommentsDeletionAuthor')     .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsDeletionModerator')  .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEditingAuthor')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEditingModerator')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEnableVoting')       .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEnableRss')          .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsShowDeleted')        .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsTextMaxLength')      .should('be.visible').and('be.enabled').and('have.value', '1024');
                cy.get('@cfgMarkdownImagesEnabled')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownLinksEnabled')       .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownSpoilersEnabled')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownTablesEnabled')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgEmbedOriginsAllowed')        .should('be.visible').and('be.enabled').and('have.value', '$,null');
                cy.get('@cfgLegalPrivacyPolicyUrl')      .should('be.visible').and('be.enabled').and('have.value', '');
                cy.get('@cfgLegalTosUrl')                .should('be.visible').and('be.enabled').and('have.value', '');

                // Authentication
                cy.get('@tabAuth').click();
                checkActiveTabs([false, true, false, false]);
                makeAuthAliases(false);
                // -- Options
                cy.get('@cfgLoginShowForUnauth')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgUnregRequireName')     .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@cfgSignupEnableFederated').should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgSignupEnableLocal')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgSignupEnableSso')      .should('be.visible').and('be.enabled').and('be.checked');
                // -- Methods
                cy.get('@authAnonymous').should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@authLocal')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authApple')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authFacebook') .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGithub')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGitlab')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGoogle')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authTwitter')  .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authSso')      .should('be.visible').and('be.enabled').and('not.be.checked');

                // Moderation
                cy.get('@tabModeration').click();
                checkActiveTabs([false, false, true, false]);
                makeModerationAliases();
                cy.get('@modAnonymous')          .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modAuthenticated')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modNumCommentsOn')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modUserAgeDaysOn')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modLinks')              .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modImages')             .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modNotifyPolicyNone')   .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modNotifyPolicyPending').should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modNotifyPolicyAll')    .should('be.visible').and('be.enabled').and('not.be.checked');

                // Extensions
                cy.get('@tabExtensions').click();
                checkActiveTabs([false, false, false, true]);
                makeExtensionsAliases();
                cy.get('@extAkismetEnabled')    .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@extApiLayerEnabled')   .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@extPerspectiveEnabled').should('be.visible').and('be.enabled').and('not.be.checked');

                // Back to General
                cy.get('@tabGeneral').click();
                checkActiveTabs([true, false, false, false]);

                // Click on Cancel and return to domain list
                cy.get('@btnCancel').click();
                cy.isAt(PATHS.manage.domains);
            });

            it('validates input', () => {
                // Click on Submit to engage validation
                cy.get('@btnSubmit').click();
                checkValidations(true, false);
            });

            it('doesn\'t allow adding domain with existing host', () => {
                // Try localhost
                cy.get('@name').setValue('Duplicate');
                cy.get('@host').setValue(DOMAINS.localhost.host).type('{enter}');
                cy.dismissNotice('host-already-exists');

                // Another try
                cy.get('@host').setValue(DOMAINS.charge.host);
                cy.get('@btnSubmit').click();
                cy.dismissNotice('host-already-exists');
            });

            it('allows to add domain with only host and name', () => {
                // Intercept the HTTP request to detect the new domain's ID
                cy.intercept('POST', '/api/domains').as('postDomain');

                // Add a domain
                cy.get('@name').setValue('  Goo Gle '); // Gets trimmed
                cy.get('@host').setValue('google.com').type('{enter}');
                cy.get('@btnSubmit').buttonDone('data-saved');

                // Wait for the HTTP request: we should land in the new domain properties
                cy.wait('@postDomain').then(int => {
                    const id = int.response.body.id;
                    cy.log('New domain ID', id);
                    cy.isAt(PATHS.manage.domains.id(id).props);

                    // Verify properties
                    cy.contains('app-domain-properties header app-domain-badge', 'google.com');
                    cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
                        ['ID',                                                      id],
                        ['Host',                                                    'google.com'],
                        ['Website name',                                            'Goo Gle'],
                        ['Read-only',                                               'No'],
                        ['Default comment sort',                                    'Newest first'],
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
                        ['Authentication methods',
                            [
                                'Local (password-based)',
                                'Apple',
                                'Facebook',
                                'GitHub',
                                'GitLab',
                                'Google',
                                'X (Twitter)',
                            ],
                        ],
                        ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
                        ['Require moderator approval on comment, if',
                            [
                                'Author is unregistered',
                                'Comment contains link',
                                'Comment contains image',
                            ],
                        ],
                        ['Email moderators',   'For comments pending moderation'],
                        ['Created',            REGEXES.datetime],
                        ['Number of comments', '0'],
                        ['Number of views',    '0'],
                        ['Comment RSS feed',   null],
                    ]);
                });

                // Go to the domain list and verify there's a new domain
                cy.sidebarClick('Domains', PATHS.manage.domains);
                cy.texts('#domain-list .domain-host')              .should('arrayMatch', ['google.com', DOMAINS.localhost.host]);
                cy.texts('#domain-list .domain-name')              .should('arrayMatch', ['Goo Gle', DOMAINS.localhost.name]);
                cy.texts('#domain-list app-domain-user-role-badge').should('arrayMatch', ['Owner', 'Owner']);
            });

            it('allows to add domain with custom settings', () => {
                // Intercept the HTTP request to detect the new domain's ID
                cy.intercept('POST', '/api/domains').as('postDomain');

                // General
                cy.get('@host').setValue('facebook.com:4551');
                cy.get('@name').setValue('Face Book');
                cy.get('@sortSD').clickLabel();
                // -- Config
                cy.get('@cfgCommentsCustomNameModerator').clickLabel();
                cy.get('@cfgCommentsDeletionAuthor')     .clickLabel();
                cy.get('@cfgCommentsDeletionModerator')  .clickLabel();
                cy.get('@cfgCommentsEditingAuthor')      .clickLabel();
                cy.get('@cfgCommentsEditingModerator')   .clickLabel();
                cy.get('@cfgCommentsEnableVoting')       .clickLabel();
                cy.get('@cfgCommentsEnableRss')          .clickLabel();
                cy.get('@cfgCommentsShowDeleted')        .clickLabel();
                cy.get('@cfgCommentsTextMaxLength')      .setValue('8987');
                cy.get('@cfgMarkdownImagesEnabled')      .clickLabel();
                cy.get('@cfgMarkdownLinksEnabled')       .clickLabel();
                cy.get('@cfgMarkdownSpoilersEnabled')    .clickLabel();
                cy.get('@cfgMarkdownTablesEnabled')      .clickLabel();
                cy.get('@cfgEmbedOriginsAllowed')        .setValue('foo,bar');
                cy.get('@cfgLegalPrivacyPolicyUrl')      .setValue('https://example.com/privacy');
                cy.get('@cfgLegalTosUrl')                .setValue('https://example.com/tos');
                // -- Check reset button
                cy.get('@domainEdit').find('#markdown_tables_enabled-revert').should('be.visible').click().should('not.exist');
                cy.get('@cfgMarkdownTablesEnabled').should('be.checked').clickLabel();

                // Auth
                cy.get('@tabAuth').click();
                makeAuthAliases(false);
                // -- Options
                cy.get('@cfgLoginShowForUnauth')   .clickLabel();
                cy.get('@cfgUnregRequireName')     .clickLabel();
                cy.get('@cfgSignupEnableFederated').clickLabel();
                cy.get('@cfgSignupEnableLocal')    .clickLabel();
                cy.get('@cfgSignupEnableSso')      .clickLabel();
                // -- Check reset button
                cy.get('@domainEdit').find('#signup_enableSso-revert').should('be.visible').click().should('not.exist');
                cy.get('@cfgSignupEnableSso').should('be.checked').clickLabel();
                // -- Methods
                cy.get('@authAnonymous').clickLabel();
                cy.get('@authLocal')    .clickLabel();
                cy.get('@authApple')    .clickLabel();
                cy.get('@authFacebook') .clickLabel();
                cy.get('@authGithub')   .clickLabel();
                cy.get('@authGitlab')   .clickLabel();
                cy.get('@authGoogle')   .clickLabel();
                cy.get('@authTwitter')  .clickLabel();
                cy.get('@authSso')      .clickLabel();
                cy.get('app-domain-edit #sso-url')            .setValue('https://sso.facebook.com');
                cy.get('app-domain-edit #sso-non-interactive').clickLabel();

                // Moderation
                cy.get('@tabModeration').click();
                makeModerationAliases();
                cy.get('@modAnonymous')          .clickLabel();
                cy.get('@modAuthenticated')      .clickLabel();
                cy.get('@modNumCommentsOn')      .clickLabel();
                cy.get('@modUserAgeDaysOn')      .clickLabel();
                cy.get('@modLinks')              .clickLabel();
                cy.get('@modImages')             .clickLabel();
                cy.get('@modNotifyPolicyNone')   .clickLabel();
                cy.get('app-domain-edit #mod-num-comments') .setValue('42');
                cy.get('app-domain-edit #mod-user-age-days').setValue('47');

                // Extensions
                cy.get('@tabExtensions').click();
                makeExtensionsAliases();
                cy.get('@extAkismetEnabled')                                    .clickLabel();
                cy.get('app-domain-edit #extension-akismet-config')             .setValue('apiKey=s3cret');
                cy.get('@extApiLayerEnabled')                                   .clickLabel();
                cy.get('app-domain-edit #extension-apiLayer-spamChecker-config').setValue('# Stricter\nthreshold=3');
                cy.get('@extPerspectiveEnabled')                                .clickLabel();
                cy.get('app-domain-edit #extension-perspective-config')         .setValue('toxicity=0.3\nthreat=0.9');

                // Save the new domain
                cy.get('app-domain-edit button[type=submit]').click().buttonDone('data-saved');

                // Wait for the HTTP request: we should land in the new domain properties
                cy.wait('@postDomain').then(int => {
                    const id = int.response.body.id;
                    cy.log('New domain ID', id);
                    cy.isAt(PATHS.manage.domains.id(id).props);

                    // Verify properties
                    cy.contains('app-domain-properties header app-domain-badge', 'facebook.com:4551');
                    cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
                        ['ID',                                                      id],
                        ['Host',                                                    'facebook.com:4551'],
                        ['Website name',                                            'Face Book'],
                        ['Read-only',                                               'No'],
                        ['Default comment sort',                                    'Most upvoted first'],
                        ['Authentication'],
                            ['Require a CAPTCHA for commenter registration',        'Yes'],
                            ['Require a CAPTCHA for unregistered comments',         'Yes'],
                            ['Show login dialog for unauthenticated users',         'No'],
                            ['Require a name for unregistered commenters',          'Yes'],
                            ['Enable commenter registration via external provider', 'No'],
                            ['Enable local commenter registration',                 'No'],
                            ['Enable commenter registration via SSO',               'No'],
                        ['Comments'],
                            ['Allow moderators to set custom name',                 'Yes'],
                            ['Allow comment authors to delete comments',            'No'],
                            ['Allow moderators to delete comments',                 'No'],
                            ['Allow comment authors to edit comments',              'No'],
                            ['Allow moderators to edit comments',                   'No'],
                            ['Enable voting on comments',                           'No'],
                            ['Enable comment RSS feeds',                            'No'],
                            ['Show deleted comments',                               'No'],
                            ['Maximum comment text length',                         '8,987'],
                        ['Markdown'],
                            ['Enable images in comments',                           'No'],
                            ['Enable links in comments',                            'No'],
                            ['Enable spoilers in comments',                         'No'],
                            ['Enable tables in comments',                           'No'],
                        ['Miscellaneous'],
                            ['Allowed origins for embedded Comentario',             'foo,bar'],
                            ['Privacy Policy URL',                                  'https://example.com/privacy'],
                            ['Terms of Service URL',                                'https://example.com/tos'],
                        ['Authentication methods',
                            [
                                'Commenting without registration',
                                'Non-interactive Single Sign-On',
                                    'via https://sso.facebook.com',
                            ],
                        ],
                        ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
                        ['Require moderator approval on comment, if',
                            [
                                'Author is authenticated',
                                'Author has less than 42 approved comments',
                                'Author is registered less than 47 days ago',
                            ],
                        ],
                        ['Email moderators', 'Don\'t email'],
                        ['Extensions',
                            [
                                'Akismet',
                                'APILayer SpamChecker',
                                'Perspective',
                            ],
                        ],
                        ['Created',            REGEXES.datetime],
                        ['Number of comments', '0'],
                        ['Number of views',    '0'],
                        ['Comment RSS feed',   null],
                    ]);
                });

                // Go to the domain list and verify there's a new domain
                cy.sidebarClick('Domains', PATHS.manage.domains);
                cy.texts('#domain-list .domain-host')              .should('arrayMatch', ['facebook.com:4551', DOMAINS.localhost.host]);
                cy.texts('#domain-list .domain-name')              .should('arrayMatch', ['Face Book', DOMAINS.localhost.name]);
                cy.texts('#domain-list app-domain-user-role-badge').should('arrayMatch', ['Owner', 'Owner']);
            });
        });
    });

    context('for editing existing domain', () => {

        const pagePath = PATHS.manage.domains.id(DOMAINS.localhost.id).edit;

        it('stays on the page after reload', () => cy.verifyStayOnReload(pagePath, USERS.ace));

        context('unauthenticated user', () => {

            [
                {name: 'superuser', user: USERS.root,         dest: 'back'},
                {name: 'owner',     user: USERS.ace,          dest: 'back'},
                {name: 'moderator', user: USERS.king,         dest: 'to Domains', redir: PATHS.manage.domains._},
                {name: 'commenter', user: USERS.commenterTwo, dest: 'to Domains', redir: PATHS.manage.domains._},
                {name: 'readonly',  user: USERS.commenterOne, dest: 'to Domains', redir: PATHS.manage.domains._},
            ]
                .forEach(test =>
                    it(`redirects ${test.name} user to login and ${test.dest}`, () =>
                        cy.verifyRedirectsAfterLogin(pagePath, test.user, test.redir)));
        });

        context('for owner user', () => {

            beforeEach(() => {
                cy.loginViaApi(USERS.ace, pagePath);
                cy.hasTitle('Edit domain');
                makeAliases(true);
                makeGeneralAliases(); // The General tab is already active
            });

            it('has all necessary controls', () => {
                // Check page content
                cy.get('@domainEdit').texts('li[ngbnavitem]')
                    .should('arrayMatch', ['General', 'Authentication' + '9', 'Moderation', 'Extensions']);
                cy.get('@btnCancel').should('be.visible');
                cy.get('@btnSubmit').should('be.visible').should('be.enabled').should('have.text', 'Save');

                // General
                checkActiveTabs([true, false, false, false]);
                cy.get('@host')  .should('be.visible').and('have.value', DOMAINS.localhost.host).and('be.enabled').and('have.attr', 'readonly');
                cy.get('@name')  .should('be.visible').and('have.value', DOMAINS.localhost.name).and('be.enabled');
                cy.get('@sortTA').should('be.checked');
                // -- Config
                cy.get('@cfgCommentsCustomNameModerator').should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@cfgCommentsDeletionAuthor')     .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsDeletionModerator')  .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEditingAuthor')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEditingModerator')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEnableVoting')       .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsEnableRss')          .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsShowDeleted')        .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgCommentsTextMaxLength')      .should('be.visible').and('be.enabled').and('have.value', '4096');
                cy.get('@cfgMarkdownImagesEnabled')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownLinksEnabled')       .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownSpoilersEnabled')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgMarkdownTablesEnabled')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgEmbedOriginsAllowed')        .should('be.visible').and('be.enabled').and('have.value', '$');
                cy.get('@cfgLegalPrivacyPolicyUrl')      .should('be.visible').and('be.enabled').and('have.value', '');
                cy.get('@cfgLegalTosUrl')                .should('be.visible').and('be.enabled').and('have.value', '');

                // Authentication
                cy.get('@tabAuth').click();
                checkActiveTabs([false, true, false, false]);
                makeAuthAliases(true);
                // -- Options
                cy.get('@cfgLoginShowForUnauth')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgUnregRequireName')     .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@cfgSignupEnableFederated').should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgSignupEnableLocal')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@cfgSignupEnableSso')      .should('be.visible').and('be.enabled').and('be.checked');
                // -- Methods
                cy.get('@authAnonymous').should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authLocal')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authApple')    .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authFacebook') .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGithub')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGitlab')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authGoogle')   .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authTwitter')  .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authSso')      .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@authSsoUrl')   .should('be.visible').and('be.enabled').and('have.value', `${Cypress.config().baseUrl}/api/e2e/oauth/${DOMAINS.localhost.id}/sso/noninteractive`);
                cy.get('@authSsoNonInt').should('be.visible').and('be.enabled').and('be.checked');

                // Moderation
                cy.get('@tabModeration').click();
                checkActiveTabs([false, false, true, false]);
                makeModerationAliases();
                cy.get('@modAnonymous')          .should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modAuthenticated')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modNumCommentsOn')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modUserAgeDaysOn')      .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modLinks')              .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modImages')             .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modNotifyPolicyNone')   .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@modNotifyPolicyPending').should('be.visible').and('be.enabled').and('be.checked');
                cy.get('@modNotifyPolicyAll')    .should('be.visible').and('be.enabled').and('not.be.checked');

                // Extensions
                cy.get('@tabExtensions').click();
                checkActiveTabs([false, false, false, true]);
                makeExtensionsAliases();
                cy.get('@extAkismetEnabled')    .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@extApiLayerEnabled')   .should('be.visible').and('be.enabled').and('not.be.checked');
                cy.get('@extPerspectiveEnabled').should('be.visible').and('be.enabled').and('not.be.checked');

                // Back to General
                cy.get('@tabGeneral').click();
                checkActiveTabs([true, false, false, false]);

                // Click on Cancel and return to domain properties
                cy.get('@btnCancel').click();
                cy.isAt(PATHS.manage.domains.id(DOMAINS.localhost.id).props);
            });

            it('validates input', () => {
                // Make form invalid, then click on Submit to engage validation
                cy.get('@domainEdit').find('#name').setValue('x'.repeat(256));
                cy.get('@btnSubmit').click();
                checkValidations(false, true);
            });

            it('allows to enable the proof-of-work CAPTCHA', () => {
                cy.get('@tabExtensions').click();
                makeExtensionsAliases();

                // Extensions are grouped by kind
                cy.get('@domainEdit').texts('app-domain-edit-extensions h6')
                    .should('arrayMatch', ['Spam and toxicity checking', 'CAPTCHA']);

                // Proof of work has only the difficulty to configure
                cy.get('@extPowEnabled').should('not.be.checked').clickLabel().should('be.checked');
                cy.get('@domainEdit').find('#extension-comentario-pow-config').should('have.value', 'maxNumber=100000')
                    .setValue('maxNumber=200000');

                // Save and verify the extension is enabled
                cy.get('app-domain-edit button[type=submit]').click().buttonDone('data-saved');
                cy.isAt(PATHS.manage.domains.id(DOMAINS.localhost.id).props);
                cy.contains('#domainDetailTable dt', 'Extensions').next().should('contain.text', 'Proof of work');
                cy.get('#domain-captcha').should('contain.text', 'Proof of work');
            });

            it('allows to edit domain', () => {
                // General
                cy.get('@name').setValue('Big Time');
                cy.get('@sortSA').clickLabel();
                // -- Config
                cy.get('@cfgCommentsCustomNameModerator').clickLabel();
                cy.get('@cfgCommentsDeletionAuthor')     .clickLabel();
                cy.get('@cfgCommentsDeletionModerator')  .clickLabel();
                cy.get('@cfgCommentsEditingAuthor')      .clickLabel();
                cy.get('@cfgCommentsEditingModerator')   .clickLabel();
                cy.get('@cfgCommentsEnableVoting')       .clickLabel();
                cy.get('@cfgCommentsEnableRss')          .clickLabel();
                cy.get('@cfgCommentsShowDeleted')        .clickLabel();
                cy.get('@cfgCommentsTextMaxLength')      .setValue('123456');
                cy.get('@cfgMarkdownImagesEnabled')      .clickLabel();
                cy.get('@cfgMarkdownLinksEnabled')       .clickLabel();
                cy.get('@cfgMarkdownSpoilersEnabled')    .clickLabel();
                cy.get('@cfgMarkdownTablesEnabled')      .clickLabel();
                cy.get('@cfgEmbedOriginsAllowed')        .setValue('bar,$');
                cy.get('@cfgLegalPrivacyPolicyUrl')      .setValue('https://default.example.com/privacy');
                cy.get('@cfgLegalTosUrl')                .setValue('https://default.example.com/tos');
                // -- Check reset button
                cy.get('@domainEdit').find('#markdown_links_enabled-revert').should('be.visible').click().should('not.exist');
                cy.get('@cfgMarkdownLinksEnabled').should('be.checked').clickLabel();

                // Auth
                cy.get('@tabAuth').click();
                makeAuthAliases(false);
                // -- Options
                cy.get('@cfgLoginShowForUnauth')   .clickLabel();
                cy.get('@cfgUnregRequireName')     .clickLabel();
                cy.get('@cfgSignupEnableFederated').clickLabel();
                cy.get('@cfgSignupEnableLocal')    .clickLabel();
                cy.get('@cfgSignupEnableSso')      .clickLabel();
                // -- Check reset button
                cy.get('@domainEdit').find('#signup_enableLocal-revert').should('be.visible').click().should('not.exist');
                cy.get('@cfgSignupEnableLocal').should('be.checked').clickLabel();
                // -- Methods
                cy.get('@authAnonymous').clickLabel();
                cy.get('@authLocal')    .clickLabel();
                cy.get('@authApple')    .clickLabel();
                cy.get('@authFacebook') .clickLabel();
                cy.get('@authGithub')   .clickLabel();
                cy.get('@authGitlab')   .clickLabel();
                cy.get('@authGoogle')   .clickLabel();
                cy.get('@authTwitter')  .clickLabel();
                cy.get('@authSso')      .clickLabel();
                // Check there's "no auth method available" warning
                cy.contains('div[ngbnavpane] .notice-warning', 'No authentication method enabled').should('be.visible');
                // Enable local
                cy.get('@authLocal').clickLabel();

                // Moderation
                cy.get('@tabModeration').click();
                makeModerationAliases();
                cy.get('@modAnonymous')      .clickLabel();
                cy.get('@modAuthenticated')  .clickLabel();
                cy.get('@modNumCommentsOn')  .clickLabel();
                cy.get('@modUserAgeDaysOn')  .clickLabel();
                cy.get('@modLinks')          .clickLabel();
                cy.get('@modImages')         .clickLabel();
                cy.get('@modNotifyPolicyAll').clickLabel();
                cy.get('app-domain-edit #mod-num-comments') .setValue('15');
                cy.get('app-domain-edit #mod-user-age-days').setValue('672');

                // Extensions
                cy.get('@tabExtensions').click();
                makeExtensionsAliases();
                cy.get('@extAkismetEnabled')                                    .clickLabel();
                cy.get('app-domain-edit #extension-akismet-config')             .setValue('apiKey=s3cret');
                cy.get('@extApiLayerEnabled')                                   .clickLabel();
                cy.get('app-domain-edit #extension-apiLayer-spamChecker-config').setValue('# Stricter\nthreshold=3');
                cy.get('@extPerspectiveEnabled')                                .clickLabel();
                cy.get('app-domain-edit #extension-perspective-config')         .setValue('toxicity=0.3\nthreat=0.9');
                cy.get('app-domain-edit button[type=submit]').click().buttonDone('data-saved');
                cy.isAt(PATHS.manage.domains.id(DOMAINS.localhost.id).props);

                // Verify properties
                cy.get('#domainDetailTable').dlTexts().should('matrixMatch', [
                    ['ID',                                                      DOMAINS.localhost.id],
                    ['Host',                                                    DOMAINS.localhost.host],
                    ['Website name',                                            'Big Time'],
                    ['Read-only',                                               'No'],
                    ['Default comment sort',                                    'Least upvoted first'],
                    ['Authentication'],
                        ['Require a CAPTCHA for commenter registration',        'Yes'],
                        ['Require a CAPTCHA for unregistered comments',         'Yes'],
                        ['Show login dialog for unauthenticated users',         'No'],
                        ['Require a name for unregistered commenters',          'Yes'],
                        ['Enable commenter registration via external provider', 'No'],
                        ['Enable local commenter registration',                 'No'],
                        ['Enable commenter registration via SSO',               'No'],
                    ['Comments'],
                        ['Allow moderators to set custom name',                 'Yes'],
                        ['Allow comment authors to delete comments',            'No'],
                        ['Allow moderators to delete comments',                 'No'],
                        ['Allow comment authors to edit comments',              'No'],
                        ['Allow moderators to edit comments',                   'No'],
                        ['Enable voting on comments',                           'No'],
                        ['Enable comment RSS feeds',                            'No'],
                        ['Show deleted comments',                               'No'],
                        ['Maximum comment text length',                         '123,456'],
                    ['Markdown'],
                        ['Enable images in comments',                           'No'],
                        ['Enable links in comments',                            'No'],
                        ['Enable spoilers in comments',                         'No'],
                        ['Enable tables in comments',                           'No'],
                    ['Miscellaneous'],
                        ['Allowed origins for embedded Comentario',             'bar,$'],
                        ['Privacy Policy URL',                                  'https://default.example.com/privacy'],
                        ['Terms of Service URL',                                'https://default.example.com/tos'],
                    ['Authentication methods',                                  'Local (password-based)'],
                    ['CAPTCHA', 'None: no CAPTCHA extension is enabled'],
                    ['Require moderator approval on comment, if',
                        [
                            'Author is authenticated',
                            'Author has less than 15 approved comments',
                            'Author is registered less than 672 days ago',
                            'Comment contains link',
                            'Comment contains image',
                        ],
                    ],
                    ['Email moderators', 'For all new comments'],
                    ['Extensions',
                        [
                            'Akismet',
                            'APILayer SpamChecker',
                            'Perspective',
                        ],
                    ],
                    ['Created',            REGEXES.datetime],
                    ['Number of comments', '38'],
                    ['Number of views',    '5'],
                    ['Comment RSS feed',   null],
                ]);

                // Edit the domain again and verify control values
                cy.contains('app-domain-detail a', 'Edit settings').click();
                cy.isAt(pagePath);

                // General
                makeGeneralAliases();
                cy.get('@name')  .should('have.value', 'Big Time');
                cy.get('@sortSA').should('be.checked');
                // -- Config
                cy.get('@cfgCommentsCustomNameModerator').should('be.checked');
                cy.get('@cfgCommentsDeletionAuthor')     .should('not.be.checked');
                cy.get('@cfgCommentsDeletionModerator')  .should('not.be.checked');
                cy.get('@cfgCommentsEditingAuthor')      .should('not.be.checked');
                cy.get('@cfgCommentsEditingModerator')   .should('not.be.checked');
                cy.get('@cfgCommentsEnableVoting')       .should('not.be.checked');
                cy.get('@cfgCommentsEnableRss')          .should('not.be.checked');
                cy.get('@cfgCommentsShowDeleted')        .should('not.be.checked');
                cy.get('@cfgCommentsTextMaxLength')      .should('have.value', '123456');
                cy.get('@cfgMarkdownImagesEnabled')      .should('not.be.checked');
                cy.get('@cfgMarkdownLinksEnabled')       .should('not.be.checked');
                cy.get('@cfgMarkdownSpoilersEnabled')    .should('not.be.checked');
                cy.get('@cfgMarkdownTablesEnabled')      .should('not.be.checked');
                cy.get('@cfgEmbedOriginsAllowed')        .should('have.value', 'bar,$');
                cy.get('@cfgLegalPrivacyPolicyUrl')      .should('have.value', 'https://default.example.com/privacy');
                cy.get('@cfgLegalTosUrl')                .should('have.value', 'https://default.example.com/tos');

                // Auth
                cy.contains('app-domain-edit li[ngbnavitem]', 'Authentication').click();
                makeAuthAliases(false);
                // -- Options
                cy.get('@cfgLoginShowForUnauth')   .should('not.be.checked');
                cy.get('@cfgUnregRequireName')     .should('be.checked');
                cy.get('@cfgSignupEnableFederated').should('not.be.checked');
                cy.get('@cfgSignupEnableLocal')    .should('not.be.checked');
                cy.get('@cfgSignupEnableSso')      .should('not.be.checked');
                // -- Methods
                cy.get('@authAnonymous').should('not.be.checked');
                cy.get('@authLocal')    .should('be.checked');
                cy.get('@authFacebook') .should('not.be.checked');
                cy.get('@authGithub')   .should('not.be.checked');
                cy.get('@authGitlab')   .should('not.be.checked');
                cy.get('@authGoogle')   .should('not.be.checked');
                cy.get('@authTwitter')  .should('not.be.checked');
                cy.get('@authSso')      .should('not.be.checked');

                //  Moderation
                cy.contains('app-domain-edit li[ngbnavitem]', 'Moderation').click();
                makeModerationAliases();
                cy.get('@modAnonymous')                     .should('not.be.checked');
                cy.get('@modAuthenticated')                 .should('be.checked');
                cy.get('@modNumCommentsOn')                 .should('be.checked');
                cy.get('app-domain-edit #mod-num-comments') .should('have.value', '15');
                cy.get('@modUserAgeDaysOn')                 .should('be.checked');
                cy.get('app-domain-edit #mod-user-age-days').should('have.value', '672');
                cy.get('@modLinks')                         .should('be.checked');
                cy.get('@modImages')                        .should('be.checked');
                cy.get('@modNotifyPolicyAll')               .should('be.checked');

                // Extensions
                cy.contains('app-domain-edit li[ngbnavitem]', 'Extensions').click();
                makeExtensionsAliases();
                cy.get('@extAkismetEnabled')                                    .should('be.checked');
                cy.get('app-domain-edit #extension-akismet-config')             .should('have.value', 'apiKey=********'); // Secret is masked
                cy.get('@extApiLayerEnabled')                                   .should('be.checked');
                cy.get('app-domain-edit #extension-apiLayer-spamChecker-config').should('have.value', '# Stricter\nthreshold=3');
                cy.get('@extPerspectiveEnabled')                                .should('be.checked');
                cy.get('app-domain-edit #extension-perspective-config')         .should('have.value', 'toxicity=0.3\nthreat=0.9');

                // Saving again with the masked secret as is keeps the stored value
                cy.get('app-domain-edit button[type=submit]').click().buttonDone('data-saved');

                // Go to the domain list and verify the domain is updated
                cy.sidebarClick('Domains', PATHS.manage.domains);
                cy.texts('#domain-list .domain-host')              .should('arrayMatch', [DOMAINS.localhost.host]);
                cy.texts('#domain-list .domain-name')              .should('arrayMatch', ['Big Time']);
                cy.texts('#domain-list app-domain-user-role-badge').should('arrayMatch', ['Owner']);
            });
        });
    });
    context('for editing a domain without a name', () => {

        const paths = PATHS.manage.domains.id(DOMAINS.person.id);

        it('shows the host until a name is given, which is required on saving', () => {
            cy.loginViaApi(USERS.root, paths.props);
            cy.get('#domainDetailTable').contains('dt', 'Website name').next().should('have.text', DOMAINS.person.host);

            // The name isn't prefilled, and the form can't be submitted without it
            cy.visit(paths.edit);
            makeAliases(true);
            makeGeneralAliases();
            cy.get('@name').should('have.value', '');
            cy.get('@btnSubmit').click();
            cy.get('@name').isInvalid('Please enter a value.');
            cy.isAt(paths.edit);

            // Give it a name
            cy.get('@name').setValue('Personal Site').isValid();
            cy.get('@btnSubmit').click().buttonDone('data-saved');
            cy.isAt(paths.props);
            cy.get('#domainDetailTable').contains('dt', 'Website name').next().should('have.text', 'Personal Site');
        });
    });

    context('for cloning existing domain', () => {

        const domainUrl = `/api/domains/${DOMAINS.localhost.id}`;

        beforeEach(() => {
            // Configure two extensions for the source domain, one of them holding an API key
            cy.loginViaApi(USERS.ace);
            cy.request(domainUrl).then(r => {
                const domain = {...r.body.domain};
                ['id', 'createdTime', 'isReadonly', 'ssoSecretConfigured', 'countComments', 'countViews', 'rootUrl']
                    .forEach(k => delete domain[k]);
                cy.request('PUT', domainUrl, {
                    domain,
                    configuration:   r.body.configuration.map(({key, value}: {key: string; value: string}) => ({key, value})),
                    federatedIdpIds: r.body.federatedIdpIds,
                    extensions:      [{id: 'akismet', config: 'apiKey=s3cret'}, {id: 'perspective', config: 'toxicity=0.3'}],
                }).its('status').should('eq', 200);
            });
        });

        it('clears the secrets of extensions, which aren\'t copied over', () => {
            cy.intercept('POST', '/api/domains').as('postDomain');
            cy.loginViaApi(USERS.ace, PATHS.manage.domains.id(DOMAINS.localhost.id).clone);
            makeAliases(false);
            makeGeneralAliases();
            cy.get('@host').setValue('clone.example.com');

            // The secret is cleared, everything else is kept
            cy.get('@tabExtensions').click();
            makeExtensionsAliases();
            cy.get('@extAkismetEnabled')                            .should('be.checked');
            cy.get('app-domain-edit #extension-akismet-config')     .should('have.value', 'apiKey=');
            cy.get('@extPerspectiveEnabled')                        .should('be.checked');
            cy.get('app-domain-edit #extension-perspective-config') .should('have.value', 'toxicity=0.3');

            // The clone saves fine
            cy.get('@btnSubmit').click().buttonDone('data-saved');
            cy.wait('@postDomain').its('response.statusCode').should('eq', 200);
        });
    });
});
