import { defineConfig } from 'cypress';
import installLogsPrinter from "cypress-terminal-report/src/installLogsPrinter";
import { tasks } from './cypress/support/tasks';

export default defineConfig({
    e2e: {
        setupNodeEvents(on, config) {
            // Enable the cypress-terminal-report log printer
            installLogsPrinter(on, {
                printLogsToConsole: 'onFail',
                printLogsToFile:    'always',
                outputRoot:         config.projectRoot + '/cypress/reports/',
                outputTarget: {
                    'log.html': 'html',
                    'log.txt':  'txt',
                },
            });

            // Register Node-side tasks
            on('task', tasks);

            // Chrome tweaks (Electron needs none)
            on('before:browser:launch', (browser, launchOptions) => {
                if (browser.family === 'chromium' && browser.name !== 'electron') {
                    // Don't put origins in origin-keyed agent clusters by default. Cypress' own pages on the test site's
                    // origin don't opt out of it, and once the origin is origin-keyed, it stays so for the rest of the
                    // run (Chrome reuses the tab across specs). Then document.domain is ignored, and every subsequent
                    // test site visit fails as cross-origin. Chrome only honours one --disable-features switch, so
                    // extend Cypress' own if it's there
                    const feature = 'OriginAgentClusterDefaultEnable';
                    const idx = launchOptions.args.findIndex(a => a.startsWith('--disable-features='));
                    if (idx >= 0) {
                        launchOptions.args[idx] += ',' + feature;
                    } else {
                        launchOptions.args.push('--disable-features=' + feature);
                    }

                    // Keep the password manager out of the way: after a login form submission it may show a dialog
                    // (offering to save the password, or warning about a breached one), which blocks all real input to
                    // the page
                    const prefs = launchOptions.preferences.default;
                    prefs.credentials_enable_service = false;
                    prefs.profile = {
                        ...prefs.profile,
                        password_manager_enabled:        false,
                        password_manager_leak_detection: false,
                    };
                }
                return launchOptions;
            });
        },

        // Backend's (API and the admin app) base URL
        baseUrl: 'http://localhost:8080',
        numTestsKeptInMemory: 2,

        // Present as a regular desktop Chrome on Linux, whichever browser runs the tests and whether headless or not.
        // Headless Chrome identifies itself as HeadlessChrome, which counts as a bot, and the page view statistics the
        // specs check would then differ between a headed run and a headless one
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36',

        // Use the legacy behaviour allowing for cross-origin tests
        injectDocumentDomain: true,

        // Occasionally, tests fail for no conceivable reason (most likely due to Cypress/browser quirks). Therefore we
        // want to retry at least once
        retries: {
            runMode: 1,
        },
    },
});
