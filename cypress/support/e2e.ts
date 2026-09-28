import installLogsCollector from 'cypress-terminal-report/src/installLogsCollector';
import 'cypress-axe';
import './assertions';
import './commands';

installLogsCollector();

// Cypress can occasionally try to message its primary-origin iframe after the iframe has already been removed. Ignore
// only that internal runner error; all application exceptions must still fail the test that triggered them. The message
// is matched as a substring because Cypress wraps it in its "originated from your application code" text before
// calling the handler.
Cypress.on(
    'uncaught:exception',
    err => err.message.includes('Cannot read properties of null (reading \'postMessage\')') && err.stack?.includes('PrimaryOriginCommunicator') ?
        false :
        undefined);
