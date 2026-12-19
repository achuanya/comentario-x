// Tests the extension slot (layouts/partials/ext/, the _ext cascade in config) by building the site with the neutral
// fixture in test/ext laid over it (config/test), the way an extension would lay its own files.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const docsDir = dirname(dirname(fileURLToPath(import.meta.url)));
const fixtureDir = join(docsDir, 'test', 'ext', 'content', '_ext', 'kb', 'audit-log');

const build = (dest) =>
    spawnSync('hugo', ['-DF', '--environment=test', '--destination', dest], {cwd: docsDir, encoding: 'utf-8'});

/** Returns the positions of the given needles in the haystack, failing if any isn't there. */
const positions = (haystack, ...needles) => needles.map(n => {
    const i = haystack.indexOf(n);
    assert.notEqual(i, -1, `${n} not found`);
    return i;
});

/** Asserts the needles appear in the haystack in the given order. */
const assertOrder = (haystack, ...needles) => {
    const pos = positions(haystack, ...needles);
    pos.slice(1).forEach((p, i) => assert.ok(pos[i] < p, `${needles[i]} is not before ${needles[i + 1]}`));
};

describe('extension slot', () => {
    let dest;
    const read = (path) => readFileSync(join(dest, path), 'utf-8');

    before(() => {
        dest = mkdtempSync(join(tmpdir(), 'docs-ext-'));
        const res = build(dest);
        assert.equal(res.status, 0, res.stderr);
    });

    after(() => rmSync(dest, {recursive: true, force: true}));

    it('places anchored fragments at the end of their heading\'s part, in weight order', () =>
        assertOrder(
            read('en/kb/audit-log/index.html'),
            'id="retention"', 'ACME-RETENTION', 'id="plugin-entries"', 'ACME-FIRST', 'id="acme-entries"',
            'ACME-ENTRIES', 'id="reliability"'));

    it('places unanchored fragments at the end of the content', () =>
        assertOrder(read('en/kb/audit-log/index.html'), 'id="disabling-the-audit-log"', 'ACME-TAIL', 'id="see-also"'));

    it('places fragments on section pages', () =>
        assertOrder(read('en/kb/permissions/index.html'), 'ACME-SECTION', 'class="page-tags"'));

    it('extends seeAlso from the data file, without duplicates', () => {
        const seeAlso = read('en/kb/audit-log/index.html').split('id="see-also"')[1].split('</ul>')[0];
        assert.ok(seeAlso.includes('href="/en/kb/domain/"'));
        assert.equal(seeAlso.split('href="/en/kb/permissions/superuser/"').length, 2);
    });

    it('extends the retention table from the data file, in weight order', () => {
        const table = read('en/legal/privacy/index.html').split('id="addendum-i-data-cleanup-policy"')[1].split('</table>')[0];
        assert.ok(table.includes('class="table table-striped"'));
        assertOrder(table, '<td>Comments</td>', '<td>Acme widgets</td>', '<td>ACME-RETENTION-PERIOD</td>', '<td>User sessions</td>');
    });

    it('indexes fragments with their page for search', () => {
        const index = JSON.parse(read('en/index.json'));
        const page = index.find(p => p.link.endsWith('/en/kb/audit-log/'));
        assert.ok(page.text.includes('ACME-TAIL'));
        assert.ok(!index.some(p => p.link.includes('/_ext/')));
    });

    it('never renders or lists fragments by themselves', () => {
        assert.ok(!existsSync(join(dest, 'en', '_ext')));
        assert.ok(!read('en/index.html').includes('Acme'));
        assert.ok(!read('en/kb/index.html').includes('Acme'));
    });

    it('fails the build on an anchor that isn\'t a heading', () => {
        const broken = join(fixtureDir, 'zz-broken.en.md');
        const dest2 = mkdtempSync(join(tmpdir(), 'docs-ext-broken-'));
        try {
            writeFileSync(broken, '---\nafter: no-such-heading\n---\n\nBroken.\n');
            const res = build(dest2);
            assert.notEqual(res.status, 0);
            assert.match(res.stderr, /no heading with ID "no-such-heading"/);
        } finally {
            rmSync(broken, {force: true});
            rmSync(dest2, {recursive: true, force: true});
        }
    });
});
