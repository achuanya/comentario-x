import { CommentSort, DomainExtensionParam, DomainModNotifyPolicy } from '../../../../../generated-api';
import { ConfigItemValue } from '../../../../_models/typed-config-item';

export interface DomainEditGeneralModel {
    /** Whether the domain URLs should use https://. */
    isHttps: boolean;
    /** Domain host[:port]. */
    host: string;
    /** Optional domain display name. */
    name: string;
    /** Default comment sort for the domain. */
    defaultSort: CommentSort;
}

export interface DomainEditAuthModel {
    /** Whether commenting without authentication is allowed. */
    anonymous: boolean;
    /** Whether local authentication is allowed. */
    local: boolean;
    /** Whether SSO is allowed. */
    sso: boolean;
    /** SSO server URL. */
    ssoUrl: string;
    /** Whether SSO must run non-interactively. */
    ssoNonInt: boolean;
    /** Enabled status of federated IdPs by ID. */
    federatedIdps: Record<string, boolean>;
}

export interface DomainEditModerationModel {
    /** Whether comments by anonymous users require a moderator's approval. */
    anonymous: boolean;
    /** Whether comments by authenticated users require a moderator's approval. */
    authenticated: boolean;
    /** Whether comments by users with fewer than `numComments` approved comments require a moderator's approval. */
    numCommentsOn: boolean;
    /** Minimum number of approved comments to skip a moderator's approval. */
    numComments: number;
    /** Whether comments by users registered fewer than `userAgeDays` ago require a moderator's approval. */
    userAgeDaysOn: boolean;
    /** Minimum number of user registration age in days to skip a moderator's approval. */
    userAgeDays: number;
    /** Whether comments containing an image require a moderator's approval. */
    images: boolean;
    /** Whether comments containing a link require a moderator's approval. */
    links: boolean;
    /** Moderator notification policy for the domain. */
    notifyPolicy: DomainModNotifyPolicy;
}

/** Domain extension configured for a specific domain. */
export interface ConfiguredDomainExtension {
    enabled: boolean;
    config: string;
}

/**
 * Clear the values of secret parameters in the given extension configuration, leaving everything else as is. The
 * backend only ever returns secret values masked, and a masked value can't be kept for a domain that has nothing
 * stored yet, such as a clone.
 * @param config Extension configuration, a linebreak-separated list of key=value pairs.
 * @param params Parameters accepted by the extension.
 */
export function clearExtensionSecrets(config: string, params: DomainExtensionParam[] | undefined): string {
    const secrets = new Set(params?.filter(p => p.secret).map(p => p.name));
    return config
        .split('\n')
        .map(line => {
            const i = line.indexOf('=');
            return i < 0 || line.trim().startsWith('#') || !secrets.has(line.substring(0, i).trim()) ?
                line :
                line.substring(0, i + 1);
        })
        .join('\n');
}

export interface DomainEditModel {
    general:    DomainEditGeneralModel;
    auth:       DomainEditAuthModel;
    moderation: DomainEditModerationModel;
    extensions: Record<string, ConfiguredDomainExtension>;
    config:     Record<string, ConfigItemValue>;
}

export const DEFAULT_DOMAIN_EDIT_GENERAL_MODEL: DomainEditGeneralModel = {
    isHttps:     true,
    host:        '',
    name:        '',
    defaultSort: CommentSort.Td,
};

export const DEFAULT_DOMAIN_EDIT_AUTH_MODEL: DomainEditAuthModel = {
    anonymous:     false,
    local:         true,
    sso:           false,
    ssoUrl:        '',
    ssoNonInt:     false,
    federatedIdps: {},
};

export const DEFAULT_DOMAIN_EDIT_MODERATION_MODEL: DomainEditModerationModel = {
    anonymous:     true,
    authenticated: false,
    numCommentsOn: false,
    numComments:   3,
    userAgeDaysOn: false,
    userAgeDays:   7,
    images:        true,
    links:         true,
    notifyPolicy:  DomainModNotifyPolicy.Pending,
};
