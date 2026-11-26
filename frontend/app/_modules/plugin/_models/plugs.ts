import { IconDefinition } from '@fortawesome/free-solid-svg-icons';

/** An easy-to-consume data structure describing a UI plug. */
export interface UIPlug {
    /** ID of the plugin. */
    pluginId: string;
    /** Plugin's path. */
    pluginPath: string;
    /** ID of the plug, generated from plugin ID and the plug's location. */
    id: string;
    /** Location of the plug. */
    location: string;
    /** Plug's label, translated by the backend in the current language. Absent for a plug in a location that renders no label. */
    label?: string;
    /** Plug's icon, made from the path data the plugin supplied. Absent if the plugin supplied none. */
    icon?: IconDefinition;
    /** Plug's component tag. */
    componentTag: string;
    /** Plug's path. */
    path: string;
}

/** Logo shown in the UI: the host's own, or its replacement supplied by a plugin. */
export interface UILogo {
    /** URL of the full logo. */
    url: string;
    /** URL of the square icon shown in the collapsed sidebar. */
    iconUrl: string;
    /** Alt text of the images. */
    alt: string;
}

/**
 * Context passed to plugs in domain-bound locations. Each field is set as a property on the plug's element.
 * NB: Unstable API.
 */
export interface DomainPlugContext {
    /** ID of the domain the plug is rendered for. */
    domainId: string;
}

/**
 * Context passed to plugs in user-bound locations. Each field is set as a property on the plug's element.
 * NB: Unstable API.
 */
export interface UserPlugContext {
    /** ID of the user the plug is rendered for. */
    userId: string;
}

/**
 * How a plug is laid out in its location:
 * - block: takes the full width, as a page or a section of one does. Shows a large spinner while the plugin is loading,
 *   and a load error as an alert with technical details.
 * - compact: takes the full width, but fits into a tight space such as a list item. Shows a small spinner while the
 *   plugin is loading, and a load error as an icon badge.
 * - inline: flows within the surrounding text, as a badge does. Loading and errors are shown as for compact.
 */
export type PlugLayout = 'block' | 'compact' | 'inline';

/** Any context a plug location can pass to its plugs. */
export type PlugContext = DomainPlugContext | UserPlugContext;
