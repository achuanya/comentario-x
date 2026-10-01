import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * Node-side tasks the specs and commands run with cy.task(). Exported for whatever project mounts this suite to
 * register too.
 */
export const tasks = {

    /**
     * Print a table to the terminal, used for reporting accessibility violations.
     */
    table(rows: object[]): null {
        console.table(rows);
        return null;
    },

    /**
     * Return the name of the most recently modified file in the given directory whose name matches the given regular
     * expression, or null if there's none.
     */
    latestFile({dir, pattern}: {dir: string; pattern: string}): string | null {
        const re = new RegExp(pattern);
        return readdirSync(dir)
            .filter(name => re.test(name))
            .map(name => ({name, mtime: statSync(join(dir, name)).mtimeMs}))
            .sort((a, b) => b.mtime - a.mtime)[0]?.name ?? null;
    },

    /**
     * Return the text content of the given gzip-compressed file.
     */
    gunzip(path: string): string {
        return gunzipSync(readFileSync(path)).toString('utf8');
    },
};
