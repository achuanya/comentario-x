/** Action that can be protected by a CAPTCHA challenge. */
export type CaptchaAction = 'unregisteredComment' | 'signup';

/** CAPTCHA in effect on a domain. */
export interface CaptchaInfo {
    /** CAPTCHA provider. */
    readonly provider: 'pow';
    /** Site key of the provider, if it needs one. */
    readonly siteKey?: string;
    /** Actions that require solving a CAPTCHA challenge. */
    readonly actions: CaptchaAction[];
}

/** Proof-of-work challenge, in the ALTCHA format. */
export interface PowChallenge {
    readonly algorithm:  string;
    readonly challenge:  string;
    readonly maxNumber:  number;
    readonly salt:       string;
    readonly signature:  string;
}

/**
 * Look for the number between from and to (inclusive) for which the hex-encoded SHA-256 hash of salt followed by the
 * number equals challenge, and return it, or -1 if there's none in the range. The salt must only consist of ASCII
 * characters, which is the case with any challenge issued by the server.
 *
 * NB: the function must stay self-contained, using nothing from outside its body, because its source code is what runs
 * in the Web Worker.
 */
export function powSolveRange(challenge: string, salt: string, from: number, to: number): number {
    const k = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const w = new Array<number>(64);
    const hex = (n: number) => ('0000000' + (n >>> 0).toString(16)).slice(-8);
    const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

    // Return the hex-encoded SHA-256 hash of the given ASCII string
    const sha256 = (s: string): string => {
        // Pad the message and split it into 32-bit big-endian words
        const len = s.length;
        const words = new Array<number>((((len + 8) >> 6) + 1) * 16).fill(0);
        for (let i = 0; i < len; i++) {
            words[i >> 2] |= (s.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
        }
        words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
        words[words.length - 1] = len * 8;

        // Process the blocks
        let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a,
            h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
        for (let b = 0; b < words.length; b += 16) {
            for (let i = 0; i < 64; i++) {
                if (i < 16) {
                    w[i] = words[b + i];
                } else {
                    const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
                    const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
                    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
                }
            }
            let a = h0, bb = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
            for (let i = 0; i < 64; i++) {
                const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i]) | 0;
                const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
                h = g;
                g = f;
                f = e;
                e = (d + t1) | 0;
                d = c;
                c = bb;
                bb = a;
                a = (t1 + t2) | 0;
            }
            h0 = (h0 + a) | 0;
            h1 = (h1 + bb) | 0;
            h2 = (h2 + c) | 0;
            h3 = (h3 + d) | 0;
            h4 = (h4 + e) | 0;
            h5 = (h5 + f) | 0;
            h6 = (h6 + g) | 0;
            h7 = (h7 + h) | 0;
        }
        return hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4) + hex(h5) + hex(h6) + hex(h7);
    };

    for (let n = from; n <= to; n++) {
        if (sha256(salt + n) === challenge) {
            return n;
        }
    }
    return -1;
}

/**
 * Solver of proof-of-work challenges. It runs in a Web Worker, so that the page stays responsive, and falls back to the
 * main thread, in small chunks, wherever a worker can't be started, for instance when the page's Content Security
 * Policy doesn't allow workers from blob: URLs.
 */
export class PowSolver {

    /** Number of hashes computed at a time when solving on the main thread. */
    static readonly ChunkSize = 2000;

    /**
     * Solve the given challenge and return the solution, encoded the way the server expects it.
     * @param ch Challenge to solve.
     * @param useWorker Whether to try solving in a Web Worker.
     */
    static async solve(ch: PowChallenge, useWorker = true): Promise<string> {
        if (ch.algorithm !== 'SHA-256') {
            throw new Error(`Unsupported CAPTCHA algorithm: ${ch.algorithm}`);
        }

        // Look for the number
        let n: number | undefined;
        if (useWorker) {
            n = await this.solveInWorker(ch);
        }
        if (n === undefined) {
            n = await this.solveInChunks(ch);
        }
        if (n < 0) {
            throw new Error('Failed to solve the CAPTCHA challenge');
        }

        // Encode the solution
        return btoa(JSON.stringify({
            algorithm: ch.algorithm,
            challenge: ch.challenge,
            number:    n,
            salt:      ch.salt,
            signature: ch.signature,
        }));
    }

    /**
     * Solve the given challenge in a Web Worker. Return the found number, or undefined if the worker couldn't run.
     */
    private static solveInWorker(ch: PowChallenge): Promise<number | undefined> {
        if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') {
            return Promise.resolve(undefined);
        }
        return new Promise(resolve => {
            let url: string | undefined;
            let worker: Worker | undefined;
            const done = (n: number | undefined) => {
                worker?.terminate();
                if (url) {
                    URL.revokeObjectURL(url);
                }
                resolve(n);
            };
            try {
                const src =
                    `var powSolveRange = ${powSolveRange.toString()};\n` +
                    'onmessage = function (e) { postMessage(powSolveRange(e.data.challenge, e.data.salt, 0, e.data.maxNumber)); };';
                url = URL.createObjectURL(new Blob([src], {type: 'text/javascript'}));
                worker = new Worker(url);
                worker.onmessage = e => done(typeof e.data === 'number' ? e.data : undefined);
                // A worker blocked by the CSP may fail asynchronously
                worker.onerror = e => {
                    e.preventDefault();
                    done(undefined);
                };
                worker.postMessage({challenge: ch.challenge, salt: ch.salt, maxNumber: ch.maxNumber});
            } catch {
                // Workers aren't allowed
                done(undefined);
            }
        });
    }

    /**
     * Solve the given challenge on the main thread, yielding to the event loop between chunks.
     */
    private static async solveInChunks(ch: PowChallenge): Promise<number> {
        for (let from = 0; from <= ch.maxNumber; from += this.ChunkSize) {
            const n = powSolveRange(ch.challenge, ch.salt, from, Math.min(from + this.ChunkSize - 1, ch.maxNumber));
            if (n >= 0) {
                return n;
            }
            await new Promise(resolve => setTimeout(resolve));
        }
        return -1;
    }
}
