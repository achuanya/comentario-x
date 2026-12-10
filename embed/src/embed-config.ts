/**
 * Configuration of the embed widget, provided by the backend.
 */
export interface EmbedConfig {
    /** Base URL of the Comentario instance, without a trailing slash. */
    readonly origin: string;
    /** URL to load static files (stylesheets) from, without a trailing slash. */
    readonly cdn: string;
}

/**
 * Parse the configuration injected by the backend, which is URL-encoded JSON.
 * @param s Injected configuration string.
 * @return The parsed configuration, or one with empty URLs if the string can't be parsed (as happens when the file isn't
 * served by the backend, e.g. in unit tests).
 */
export function parseEmbedConfig(s: string): EmbedConfig {
    try {
        const cfg = JSON.parse(decodeURIComponent(s));
        return {
            origin: typeof cfg?.origin === 'string' ? cfg.origin : '',
            cdn:    typeof cfg?.cdn    === 'string' ? cfg.cdn    : '',
        };
    } catch {
        return {origin: '', cdn: ''};
    }
}

/**
 * Configuration of the embed widget. The backend replaces the placeholder string with the actual configuration on
 * serving the file.
 */
export const embedConfig: EmbedConfig = parseEmbedConfig('[[[.EmbedConfig]]]');
