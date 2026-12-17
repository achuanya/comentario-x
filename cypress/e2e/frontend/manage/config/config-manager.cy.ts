import { BASE_DOCS_URL, HOME_CONTENT_URL, InstanceConfigKey, PATHS, REGEXES, UI_LANGUAGES, USERS } from '../../../../support/cy-utils';

context('Config Manager', () => {

    const pagePath        = PATHS.manage.config._;
    const pagePathStatic  = PATHS.manage.config.static;
    const pagePathDynamic = PATHS.manage.config.dynamic._;

    //------------------------------------------------------------------------------------------------------------------

    before(cy.backendReset);

    context('unauthenticated user', () => {

        it('redirects superuser to login and to static config', () =>
            cy.verifyRedirectsAfterLogin(pagePath, USERS.root, pagePathStatic));

        it('redirects regular user to login and to Dashboard', () =>
            cy.verifyRedirectsAfterLogin(pagePath, USERS.ace, PATHS.manage.dashboard));
    });

    it('has all necessary controls', () => {
        cy.loginViaApi(USERS.root, pagePath);
        cy.isAt(pagePathStatic);
        cy.hasTitle('Configuration');

        // Check the heading
        cy.get('app-config-manager').as('configManager');
        cy.get('@configManager').find('h1').should('have.text', 'Configuration').and('be.visible');

        // Check tabs
        cy.get('@configManager').find('.nav-tabs').as('tabs')
            .texts('a[ngbNavLink]').should('arrayMatch', ['Static', 'Dynamic']);
        cy.get('@tabs').contains('a[ngbNavLink]', 'Static') .as('tabStatic') .should('have.class', 'active');
        cy.get('@tabs').contains('a[ngbNavLink]', 'Dynamic').as('tabDynamic').should('not.have.class', 'active');

        // Switch to Dynamic
        cy.get('@tabDynamic').click().should('have.class', 'active');
        cy.isAt(pagePathDynamic);
        cy.hasTitle('Configuration');

        // Switch back to Static
        cy.get('@tabStatic').click().should('have.class', 'active');
        cy.isAt(pagePathStatic);
    });

    context('Static config', () => {

        context('unauthenticated user', () => {

            it('redirects superuser to login and back', () =>
                cy.verifyRedirectsAfterLogin(pagePathStatic, USERS.root));

            it('redirects regular user to login and to Dashboard', () =>
                cy.verifyRedirectsAfterLogin(pagePathStatic, USERS.ace, PATHS.manage.dashboard));
        });

        it('stays on the page after reload', () => cy.verifyStayOnReload(pagePathStatic, USERS.root));

        it('shows config items', () => {
            cy.loginViaApi(USERS.root, pagePathStatic);

            // Plugins are whatever the backend has loaded, and the row is only there if there are any
            cy.request('/api/config/versions').its('body').then(versions => {
                const plugins: {id: string; version: string}[] | undefined = versions.plugins;
                cy.get('app-static-config #staticConfigItems').as('cfgItems').dlTexts().should('matrixMatch', [
                    ['Base Comentario URL',                     Cypress.config().baseUrl + '/'],
                    ['Base documentation URL',                  BASE_DOCS_URL],
                    ['Terms of Service URL',                    `${BASE_DOCS_URL}/en/legal/tos/`],
                    ['Privacy Policy URL',                      `${BASE_DOCS_URL}/en/legal/privacy/`],
                    ['Comentario version',                      ['1.2.3', 'No upgrade available.']],
                    ['Build date',                              REGEXES.datetime],
                    ['Current server time',                     REGEXES.datetime],
                    ['Database version',                        'Multigalactic DB v417'],
                    ...(plugins?.length ? [['Plugins', plugins.map(p => `${p.id} ${p.version}`)]] : []),
                    ['Default UI language ID',                  'en'],
                    ['Homepage content URL',                    HOME_CONTENT_URL],
                    ['Configured federated identity providers', ['Apple', 'Facebook', 'GitHub', 'GitLab', 'Google', 'X (Twitter)']],
                    ['Max. number of items per page',           '25'],
                    ['Live update enabled',                     'Yes'],
                    ['Page view statistics enabled',            'Yes'],
                    ['Max. number of days in statistics',       '30'],
                    ['Outbound webhooks enabled',               'Yes'],
                    ['Available UI languages',                  Object.entries(UI_LANGUAGES).map(([k, v]) => k+v)],
                    ['Enabled extensions', [
                        'Akismet',
                        'APILayer SpamChecker',
                        'Cloudflare Turnstile',
                        'Proof of work',
                        'Google reCAPTCHA v2',
                        'Google reCAPTCHA v3',
                        'hCaptcha',
                        'Perspective',
                    ]],
                ]);
            });

            // Check clickable links
            const anchorOpts = {newTab: true, noOpener: true, noReferrer: true, noFollow: false};
            cy.get('@cfgItems').ddItem('Base Comentario URL')   .find('a').should('be.anchor', Cypress.config().baseUrl + '/',       anchorOpts);
            cy.get('@cfgItems').ddItem('Base documentation URL').find('a').should('be.anchor', `${BASE_DOCS_URL}/`,                  anchorOpts);
            cy.get('@cfgItems').ddItem('Terms of Service URL')  .find('a').should('be.anchor', `${BASE_DOCS_URL}/en/legal/tos/`,     anchorOpts);
            cy.get('@cfgItems').ddItem('Privacy Policy URL')    .find('a').should('be.anchor', `${BASE_DOCS_URL}/en/legal/privacy/`, anchorOpts);
            cy.get('@cfgItems').ddItem('Homepage content URL')  .find('a').should('be.anchor', HOME_CONTENT_URL,                     anchorOpts);
        });

        context('with page view stats disabled', () => {

            before(() => cy.backendUpdatePageViewStats(false));
            after(()  => cy.backendUpdatePageViewStats(true));

            it('shows page view statistics as disabled', () => {
                cy.loginViaApi(USERS.root, pagePathStatic);
                cy.get('app-static-config #staticConfigItems').as('cfgItems');
                cy.get('@cfgItems').ddItem('Page view statistics enabled').should('have.text', 'No');
                // The remaining items are unaffected
                cy.get('@cfgItems').ddItem('Live update enabled').should('have.text', 'Yes');
                cy.get('@cfgItems').ddItem('Max. number of days in statistics').should('have.text', '30');
            });
        });

        context('with an upgrade available', () => {

            before(() => cy.backendUpdateLatestRelease('v2.89 BooBuster', 'v2.89', 'https://yktoo.com/en/software/comentario'));

            // Don't let the upgrade notice get in the way of the subsequent tests
            after(() => cy.backendUpdateLatestRelease('v1.2.3', 'v1.2.3', 'https://gitlab.com/comentario/comentario/-/releases'));

            it('shows available upgrade', () => {
                cy.loginViaApi(USERS.root, pagePathStatic);
                cy.get('app-static-config #staticConfigItems').ddItem('Comentario version').find('a')
                    .should(
                        'be.anchor',
                        'https://yktoo.com/en/software/comentario',
                        {newTab: true, noOpener: true, noReferrer: true, noFollow: false})
                    .and('have.text', 'Upgrade available: v2.89 BooBuster');
            });
        });
    });

    context('Dynamic config', () => {

        context('unauthenticated user', () => {

            it('redirects superuser to login and back', () =>
                cy.verifyRedirectsAfterLogin(pagePathDynamic, USERS.root));

            it('redirects regular user to login and to Dashboard', () =>
                cy.verifyRedirectsAfterLogin(pagePathDynamic, USERS.ace, PATHS.manage.dashboard));
        });

        it('stays on the page after reload', () => cy.verifyStayOnReload(pagePathDynamic, USERS.root));

        it('validates input', () => {
            cy.backendReset();
            cy.loginViaApi(USERS.root, PATHS.manage.config.dynamic.edit);
            cy.hasTitle('Configuration');
            cy.get('app-config-edit').as('configEdit');

            // Remove values from inputs and click Save to trigger validation
            cy.get('@configEdit').find('#auth_login_local_maxAttempts')           .as('auth_login_local_maxAttempts').clear();
            cy.get('@configEdit').find('#domain_defaults_comments_text_maxLength').as('domain_defaults_comments_text_maxLength').clear();
            cy.get('@configEdit').find('button[type=submit]').click();

            // Still on the edit page
            cy.isAt(PATHS.manage.config.dynamic.edit);

            // Check validations: only makes sense for inputs
            cy.get('@auth_login_local_maxAttempts')           .verifyNumericInputValidation(0, 2_147_483_647, true);
            cy.get('@domain_defaults_comments_text_maxLength').verifyNumericInputValidation(140, 1_048_576,   true);
        });

        it('allows to edit config items', () => {
            cy.backendReset();
            cy.loginViaApi(USERS.root, pagePathDynamic);

            // Check the items
            cy.get('app-dynamic-config #dynamicConfigItems').dlTexts().should('matrixMatch', [
                ['Authentication'],
                    ['Failed login attempts before a CAPTCHA is required',  '3'],
                    ['Require a CAPTCHA for password reset requests',       'Yes'],
                    ['Proof-of-work CAPTCHA difficulty',                    '100,000'],
                    ['CAPTCHA provider for Administration UI',              'None'],
                    ['Require a CAPTCHA for user registration',             'Yes'],
                    ['Allow users to update their emails',                  'No'],
                    ['Max. failed login attempts',                          '5'],
                    ['New commenters must confirm their email',             'No'],
                    ['New users must confirm their email',                  'Yes'],
                    ['Enable registration of new users',                    'Yes'],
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
                ['Integrations'],
                    ['Use Gravatar for user avatars',                       'No'],
                    ['Enable outbound webhooks',                            'Yes'],
                ['Markdown'],
                    ['Enable images in comments',                           'Yes'],
                    ['Enable links in comments',                            'Yes'],
                    ['Enable spoilers in comments',                         'Yes'],
                    ['Enable tables in comments',                           'Yes'],
                ['Miscellaneous'],
                    ['Allowed origins for embedded Comentario',             '$,null'],
                    ['Privacy Policy URL',                                  ''],
                    ['Terms of Service URL',                                ''],
                    ['Non-owner users can add domains',                     'No'],
            ]);

            // Click on Edit
            cy.contains('app-dynamic-config a', 'Edit').click();
            cy.isAt(PATHS.manage.config.dynamic.edit);

            // Test cancelling
            cy.contains('app-config-edit a', 'Cancel').click();
            cy.isAt(pagePathDynamic);

            // Edit again and toggle config items
            cy.contains('app-dynamic-config a', 'Edit').click();
            cy.get('app-config-edit').as('configEdit');
            cy.get('@configEdit').find('#auth_captcha_passwordReset')                    .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#auth_captcha_provider').texts('option')         .should('arrayMatch', ['None', 'Proof of work (built in)', 'Cloudflare Turnstile', 'hCaptcha', 'Google reCAPTCHA v2', 'Google reCAPTCHA v3']);
            cy.get('@configEdit').find('#auth_captcha_provider')                         .select('Proof of work (built in)').should('have.value', 'pow');
            cy.get('@configEdit').find('#auth_emailUpdate_enabled')                      .should('not.be.checked').clickLabel().should('be.checked');
            cy.get('@configEdit').find('#auth_login_local_maxAttempts')                  .should('have.value', '5').setValue('42');
            cy.get('@configEdit').find('#auth_signup_confirm_commenter')                 .should('not.be.checked').clickLabel().should('be.checked');
            cy.get('@configEdit').find('#auth_signup_confirm_user')                      .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#auth_signup_enabled')                           .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_customName_moderator') .should('not.be.checked').clickLabel().should('be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_deletion_author')      .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_deletion_moderator')   .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_editing_author')       .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_editing_moderator')    .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_enableVoting')         .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_rss_enabled')          .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_showDeleted')          .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_comments_text_maxLength')       .should('have.value', '1024').setValue('876');
            cy.get('@configEdit').find('#domain_defaults_markdown_images_enabled')       .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_markdown_links_enabled')        .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_markdown_spoilers_enabled')     .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_markdown_tables_enabled')       .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_login_showForUnauth')           .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_login_unregistered_requireName').should('not.be.checked').clickLabel().should('be.checked');
            cy.get('@configEdit').find('#domain_defaults_signup_enableLocal')            .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_signup_enableFederated')        .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_signup_enableSso')              .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#integrations_useGravatar')                      .should('not.be.checked').clickLabel().should('be.checked');
            cy.get('@configEdit').find('#integrations_webhooks_enabled')                 .should('be.checked')    .clickLabel().should('not.be.checked');
            cy.get('@configEdit').find('#domain_defaults_embed_origins_allowed')         .should('have.value', '$,null').setValue('null,*');
            cy.get('@configEdit').find('#domain_defaults_legal_privacyPolicyUrl')        .should('have.value', '').setValue('https://example.com/privacy');
            cy.get('@configEdit').find('#domain_defaults_legal_tosUrl')                  .should('have.value', '').setValue('https://example.com/tos');
            cy.get('@configEdit').find('#operation_newOwner_enabled')                    .should('not.be.checked').clickLabel().should('be.checked');

            // Check reset buttons
            cy.get('@configEdit').find('#domain_defaults_comments_showDeleted-revert').click().should('not.exist');
            cy.get('@configEdit').find('#domain_defaults_comments_showDeleted').should('be.checked');
            cy.get('@configEdit').find('#domain_defaults_signup_enableLocal-revert').click().should('not.exist');
            cy.get('@configEdit').find('#domain_defaults_signup_enableLocal').should('be.checked');

            // Submit and see the tick on the button
            cy.get('@configEdit').find('button[type=submit]').should('have.text', 'Save').click().buttonDone('data-saved');
            cy.isAt(pagePathDynamic);

            // Verify the updated config
            cy.get('app-dynamic-config #dynamicConfigItems').dlTexts().should('matrixMatch', [
                ['Authentication'],
                    ['Failed login attempts before a CAPTCHA is required',  '3'],
                    ['Require a CAPTCHA for password reset requests',       'No'],
                    ['Proof-of-work CAPTCHA difficulty',                    '100,000'],
                    ['CAPTCHA provider for Administration UI',              'Proof of work (built in)'],
                    ['Require a CAPTCHA for user registration',             'Yes'],
                    ['Allow users to update their emails',                  'Yes'],
                    ['Max. failed login attempts',                          '42'],
                    ['New commenters must confirm their email',             'Yes'],
                    ['New users must confirm their email',                  'No'],
                    ['Enable registration of new users',                    'No'],
                    ['Require a CAPTCHA for commenter registration',        'Yes'],
                    ['Require a CAPTCHA for unregistered comments',         'Yes'],
                    ['Show login dialog for unauthenticated users',         'No'],
                    ['Require a name for unregistered commenters',          'Yes'],
                    ['Enable commenter registration via external provider', 'No'],
                    ['Enable local commenter registration',                 'Yes'],
                    ['Enable commenter registration via SSO',               'No'],
                ['Comments'],
                    ['Allow moderators to set custom name',                 'Yes'],
                    ['Allow comment authors to delete comments',            'No'],
                    ['Allow moderators to delete comments',                 'No'],
                    ['Allow comment authors to edit comments',              'No'],
                    ['Allow moderators to edit comments',                   'No'],
                    ['Enable voting on comments',                           'No'],
                    ['Enable comment RSS feeds',                            'No'],
                    ['Show deleted comments',                               'Yes'],
                    ['Maximum comment text length',                         '876'],
                ['Integrations'],
                    ['Use Gravatar for user avatars',                       'Yes'],
                    ['Enable outbound webhooks',                            'No'],
                ['Markdown'],
                    ['Enable images in comments',                           'No'],
                    ['Enable links in comments',                            'No'],
                    ['Enable spoilers in comments',                         'No'],
                    ['Enable tables in comments',                           'No'],
                ['Miscellaneous'],
                    ['Allowed origins for embedded Comentario',             'null,*'],
                    ['Privacy Policy URL',                                  'https://example.com/privacy'],
                    ['Terms of Service URL',                                'https://example.com/tos'],
                    ['Non-owner users can add domains',                     'Yes'],
            ]);

            // Reset the config to the defaults
            cy.contains('app-dynamic-config button', 'Reset to defaults').click();
            cy.confirmationDialog('Are you sure you want to reset the configuration to defaults?').dlgButtonClick('Reset configuration');
            cy.contains('app-dynamic-config button', 'Reset to defaults').buttonDone('data-updated');
            cy.get('app-dynamic-config #dynamicConfigItems').dlTexts().should('matrixMatch',  [
                ['Authentication'],
                    ['Failed login attempts before a CAPTCHA is required',  '3'],
                    ['Require a CAPTCHA for password reset requests',       'Yes'],
                    ['Proof-of-work CAPTCHA difficulty',                    '100,000'],
                    ['CAPTCHA provider for Administration UI',              'None'],
                    ['Require a CAPTCHA for user registration',             'Yes'],
                    ['Allow users to update their emails',                  'No'],
                    ['Max. failed login attempts',                          '10'],
                    ['New commenters must confirm their email',             'Yes'],
                    ['New users must confirm their email',                  'Yes'],
                    ['Enable registration of new users',                    'Yes'],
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
                ['Integrations'],
                    ['Use Gravatar for user avatars',                       'Yes'],
                    ['Enable outbound webhooks',                            'Yes'],
                ['Markdown'],
                    ['Enable images in comments',                           'No'],
                    ['Enable links in comments',                            'Yes'],
                    ['Enable spoilers in comments',                         'Yes'],
                    ['Enable tables in comments',                           'Yes'],
                ['Miscellaneous'],
                    ['Allowed origins for embedded Comentario',             '$'],
                    ['Privacy Policy URL',                                  ''],
                    ['Terms of Service URL',                                ''],
                    ['Non-owner users can add domains',                     'No'],
            ]);

            // Tweak the config using backend calls
            cy.backendUpdateDynConfig({
                [InstanceConfigKey.authEmailUpdateEnabled]:                   true,
                [InstanceConfigKey.authLoginLocalMaxAttempts]:                3,
                [InstanceConfigKey.authSignupConfirmCommenter]:               false,
                [InstanceConfigKey.authSignupConfirmUser]:                    false,
                [InstanceConfigKey.authSignupEnabled]:                        false,
                [InstanceConfigKey.domainDefaultsCommentDeletionAuthor]:      false,
                [InstanceConfigKey.domainDefaultsCommentDeletionModerator]:   true,
                [InstanceConfigKey.domainDefaultsCommentEditingAuthor]:       true,
                [InstanceConfigKey.domainDefaultsCommentEditingModerator]:    false,
                [InstanceConfigKey.domainDefaultsCommentCustomNameModerator]: true,
                [InstanceConfigKey.domainDefaultsEnableCommentVoting]:        false,
                [InstanceConfigKey.domainDefaultsEnableRss]:                  false,
                [InstanceConfigKey.domainDefaultsShowDeletedComments]:        false,
                [InstanceConfigKey.domainDefaultsMaxCommentLength]:           516,
                [InstanceConfigKey.domainDefaultsMarkdownImagesEnabled]:      true,
                [InstanceConfigKey.domainDefaultsMarkdownLinksEnabled]:       false,
                [InstanceConfigKey.domainDefaultsMarkdownSpoilersEnabled]:    false,
                [InstanceConfigKey.domainDefaultsMarkdownTablesEnabled]:      false,
                [InstanceConfigKey.domainDefaultsShowLoginForUnauth]:         false,
                [InstanceConfigKey.domainDefaultsUnregisteredRequireName]:    true,
                [InstanceConfigKey.domainDefaultsLocalSignupEnabled]:         false,
                [InstanceConfigKey.domainDefaultsFederatedSignupEnabled]:     false,
                [InstanceConfigKey.domainDefaultsSsoSignupEnabled]:           false,
                [InstanceConfigKey.domainDefaultsEmbedOriginsAllowed]:        'whatever.org',
                [InstanceConfigKey.domainDefaultsLegalPrivacyPolicyUrl]:      'https://default.example.com/privacy',
                [InstanceConfigKey.domainDefaultsLegalTosUrl]:                'https://default.example.com/tos',
                [InstanceConfigKey.integrationsUseGravatar]:                  false,
                [InstanceConfigKey.integrationsWebhooksEnabled]:              false,
                [InstanceConfigKey.operationNewOwnerEnabled]:                 true,
            });

            // Reload the page and recheck
            cy.reload();
            cy.get('app-dynamic-config #dynamicConfigItems').dlTexts().should('matrixMatch',  [
                ['Authentication'],
                    ['Failed login attempts before a CAPTCHA is required',  '3'],
                    ['Require a CAPTCHA for password reset requests',       'Yes'],
                    ['Proof-of-work CAPTCHA difficulty',                    '100,000'],
                    ['CAPTCHA provider for Administration UI',              'None'],
                    ['Require a CAPTCHA for user registration',             'Yes'],
                    ['Allow users to update their emails',                  'Yes'],
                    ['Max. failed login attempts',                          '3'],
                    ['New commenters must confirm their email',             'No'],
                    ['New users must confirm their email',                  'No'],
                    ['Enable registration of new users',                    'No'],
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
                    ['Allow moderators to delete comments',                 'Yes'],
                    ['Allow comment authors to edit comments',              'Yes'],
                    ['Allow moderators to edit comments',                   'No'],
                    ['Enable voting on comments',                           'No'],
                    ['Enable comment RSS feeds',                            'No'],
                    ['Show deleted comments',                               'No'],
                    ['Maximum comment text length',                         '516'],
                ['Integrations'],
                    ['Use Gravatar for user avatars',                       'No'],
                    ['Enable outbound webhooks',                            'No'],
                ['Markdown'],
                    ['Enable images in comments',                           'Yes'],
                    ['Enable links in comments',                            'No'],
                    ['Enable spoilers in comments',                         'No'],
                    ['Enable tables in comments',                           'No'],
                ['Miscellaneous'],
                    ['Allowed origins for embedded Comentario',             'whatever.org'],
                    ['Privacy Policy URL',                                  'https://default.example.com/privacy'],
                    ['Terms of Service URL',                                'https://default.example.com/tos'],
                    ['Non-owner users can add domains',                     'Yes'],
            ]);
        });
    });
});
