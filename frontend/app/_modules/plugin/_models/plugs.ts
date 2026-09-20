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
    /** Plug's component tag. */
    componentTag: string;
    /** Plug's path. */
    path: string;
}
