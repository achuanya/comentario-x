// Tests the Google Analytics snippet (layouts/partials/google-analytics.html): rendered only when the build's
// environment sets services.googleAnalytics.id, which the default config leaves empty and only edge sets
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const docsDir = dirname(dirname(fileURLToPath(import.meta.url)));
const dests = [];

/** Builds the site in the given environment, returning the ID the home page reports to, or undefined if none. */
const reportedID = (env) => {
    const dest = mkdtempSync(join(tmpdir(), `docs-analytics-${env}-`));
    dests.push(dest);
    const res = spawnSync('hugo', ['--environment', env, '--destination', dest], {cwd: docsDir, encoding: 'utf-8'});
    assert.equal(res.status, 0, res.stderr);
    const html = readFileSync(join(dest, 'en', 'index.html'), 'utf-8');
    return html.match(/googletagmanager\.com\/gtag\/js\?id=([^"&]*)"/)?.[1];
};

/** Returns the ID the given environment's config sets. */
const configuredID = (env) =>
    readFileSync(join(docsDir, 'config', env, 'hugo.yaml'), 'utf-8').match(/^\s+id:\s*'([^']+)'/m)[1];

describe('Google Analytics', () => {
    after(() => dests.forEach(d => rmSync(d, {recursive: true, force: true})));

    it('reports nowhere by default', () => assert.equal(reportedID('test'), undefined));

    it('reports nowhere in a production build', () => assert.equal(reportedID('production'), undefined));

    it('reports to the edge property in an edge build', () => {
        const id = configuredID('edge');
        assert.match(id, /^G-/);
        assert.equal(reportedID('edge'), id);
    });
});
