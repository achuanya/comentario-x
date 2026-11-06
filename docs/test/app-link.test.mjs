// Tests app:// links (layouts/_default/_markup/render-link.html): they lead into the Comentario instance at
// params.comentarioBaseUrl, in the page's language, and are plain text when the build sets no instance, as the default
// config doesn't. The link is in the fixture in test/ext (acme-app-link)
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const docsDir = dirname(dirname(fileURLToPath(import.meta.url)));
const dests = [];

/** Builds the test site with the given instance base URL (none if undefined), returning the fixture's paragraph. */
const fixtureHTML = (baseUrl) => {
    const dest = mkdtempSync(join(tmpdir(), 'docs-app-link-'));
    dests.push(dest);
    const env = {...process.env};
    delete env.HUGO_PARAMS_COMENTARIOBASEURL;
    if (baseUrl !== undefined) {
        env.HUGO_PARAMS_COMENTARIOBASEURL = baseUrl;
    }
    const res = spawnSync('hugo', ['-DF', '--environment=test', '--destination', dest], {cwd: docsDir, encoding: 'utf-8', env});
    assert.equal(res.status, 0, res.stderr);
    const html = readFileSync(join(dest, 'en', 'kb', 'audit-log', 'index.html'), 'utf-8');
    const m = html.match(/ACME-APP-LINK:(.*?)<\/p>/s);
    assert.ok(m, 'fixture not found');
    return m[1];
};

describe('app:// links', () => {
    after(() => dests.forEach(d => rmSync(d, {recursive: true, force: true})));

    it('are plain text with no instance set', () => {
        const html = fixtureHTML(undefined);
        assert.ok(!html.includes('<a '), html);
        assert.ok(html.includes('your profile'), html);
    });

    it('lead into the instance, in the page\'s language, with query and fragment', () =>
        assert.ok(
            fixtureHTML('https://app.example.com/').includes(
                '<a href="https://app.example.com/en/manage/account/profile?tab=security#recent" class="app-link" title="Open in Comentario" rel="noopener" target="_blank">your profile</a>'),
            'link not rendered'));

    it('lead into the edge instance in an edge build', () => {
        const dest = mkdtempSync(join(tmpdir(), 'docs-app-link-edge-'));
        dests.push(dest);
        const res = spawnSync('hugo', ['--environment=edge', '--destination', dest], {cwd: docsDir, encoding: 'utf-8'});
        assert.equal(res.status, 0, res.stderr);
        const html = readFileSync(join(dest, 'en', 'kb', 'audit-log', 'index.html'), 'utf-8');
        assert.ok(html.includes('href="https://edge.comentario.app/en/manage/account/profile" class="app-link" title="Open in Comentario"'), 'link not rendered');
    });
});
