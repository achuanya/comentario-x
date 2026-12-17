import { DynamicConfigItem } from '../../generated-api';
import { ConfigItemValue, TypedConfigItem } from './typed-config-item';
import { max, maxLength, min, required, SchemaFn, SchemaPath } from '@angular/forms/signals';
import { Schemas } from '../_utils/schemas';

/** Instance domain defaults key prefix. */
export const ConfigKeyDomainDefaultsPrefix = 'domain.defaults.';

/** Domain config item keys. */
export enum DomainConfigItemKey {
    commentDeletionAuthor      = 'comments.deletion.author',
    commentDeletionModerator   = 'comments.deletion.moderator',
    commentEditingAuthor       = 'comments.editing.author',
    commentEditingModerator    = 'comments.editing.moderator',
    commentCustomNameModerator = 'comments.customName.moderator',
    enableCommentVoting        = 'comments.enableVoting',
    enableRss                  = 'comments.rss.enabled',
    showDeletedComments        = 'comments.showDeleted',
    maxCommentLength           = 'comments.text.maxLength',
    markdownImagesEnabled      = 'markdown.images.enabled',
    markdownLinksEnabled       = 'markdown.links.enabled',
    markdownSpoilersEnabled    = 'markdown.spoilers.enabled',
    markdownTablesEnabled      = 'markdown.tables.enabled',
    showLoginForUnauth         = 'login.showForUnauth',
    unregisteredRequireName    = 'login.unregistered.requireName',
    localSignupEnabled         = 'signup.enableLocal',
    federatedSignupEnabled     = 'signup.enableFederated',
    ssoSignupEnabled           = 'signup.enableSso',
    embedOriginsAllowed        = 'embed.origins.allowed',
    legalPrivacyPolicyUrl      = 'legal.privacyPolicyUrl',
    legalTosUrl                = 'legal.tosUrl',
    captchaUnregistered        = 'captcha.unregistered',
    captchaSignup              = 'captcha.signup',
}

/** Instance dynamic config item keys. */
export enum InstanceConfigItemKey {
    authCaptchaLoginAfterFailures          = 'auth.captcha.login.afterFailures',
    authCaptchaPasswordReset               = 'auth.captcha.passwordReset',
    authCaptchaPowMaxNumber                = 'auth.captcha.pow.maxNumber',
    authCaptchaProvider                    = 'auth.captcha.provider',
    authCaptchaSignup                      = 'auth.captcha.signup',
    authEmailUpdateEnabled                 = 'auth.emailUpdate.enabled',
    authLoginLocalMaxAttempts              = 'auth.login.local.maxAttempts',
    authSignupConfirmCommenter             = 'auth.signup.confirm.commenter',
    authSignupConfirmUser                  = 'auth.signup.confirm.user',
    authSignupEnabled                      = 'auth.signup.enabled',
    integrationsUseGravatar                = 'integrations.useGravatar',
    integrationsWebhooksEnabled            = 'integrations.webhooks.enabled',
    operationNewOwnerEnabled               = 'operation.newOwner.enabled',
    // Domain defaults
    domainDefaultsCommentDeletionAuthor      = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.commentDeletionAuthor,
    domainDefaultsCommentDeletionModerator   = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.commentDeletionModerator,
    domainDefaultsCommentEditingAuthor       = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.commentEditingAuthor,
    domainDefaultsCommentEditingModerator    = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.commentEditingModerator,
    domainDefaultsCommentCustomNameModerator = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.commentCustomNameModerator,
    domainDefaultsEnableCommentVoting        = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.enableCommentVoting,
    domainDefaultsEnableRss                  = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.enableRss,
    domainDefaultsShowDeletedComments        = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.showDeletedComments,
    domainDefaultsMaxCommentLength           = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.maxCommentLength,
    domainDefaultsMarkdownImagesEnabled      = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.markdownImagesEnabled,
    domainDefaultsMarkdownLinksEnabled       = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.markdownLinksEnabled,
    domainDefaultsMarkdownSpoilersEnabled    = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.markdownSpoilersEnabled,
    domainDefaultsMarkdownTablesEnabled      = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.markdownTablesEnabled,
    domainDefaultsShowLoginForUnauth         = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.showLoginForUnauth,
    domainDefaultsUnregisteredRequireName    = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.unregisteredRequireName,
    domainDefaultsLocalSignupEnabled         = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.localSignupEnabled,
    domainDefaultsFederatedSignupEnabled     = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.federatedSignupEnabled,
    domainDefaultsSsoSignupEnabled           = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.ssoSignupEnabled,
    domainDefaultsEmbedOriginsAllowed        = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.embedOriginsAllowed,
    domainDefaultsLegalPrivacyPolicyUrl      = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.legalPrivacyPolicyUrl,
    domainDefaultsLegalTosUrl                = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.legalTosUrl,
    domainDefaultsCaptchaUnregistered        = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.captchaUnregistered,
    domainDefaultsCaptchaSignup              = ConfigKeyDomainDefaultsPrefix + DomainConfigItemKey.captchaSignup,
}

/**
 * Dynamic instance or domain configuration, which provides items either mapped by key or grouped by section, in a
 * predictable order.
 */
export class DynamicConfig {

    /** Configuration items, mapped by key. */
    readonly byKey: Record<string, TypedConfigItem>;

    /** Configuration items, grouped by section key. */
    readonly bySection: Record<string, TypedConfigItem[]>;

    constructor(
        configItems?: DynamicConfigItem[],
    ) {
        // Convert configuration items into typed ones, and sort them by section, then by item key
        const items = configItems
            ?.map(i => new TypedConfigItem(i))
            .sort((a, b) => a.section?.localeCompare(b.section ?? '') || a.key.localeCompare(b.key));

        // Create configuration item maps
        this.byKey     = this.getConfigByKey(items);
        this.bySection = this.getConfigBySection(items);
    }

    /** All config items as a list. */
    get items(): TypedConfigItem[] {
        return Object.values(this.byKey);
    }

    /** All config section keys as a list. */
    get sections(): string[] {
        return Object.keys(this.bySection);
    }

    /**
     * Return a clone of this config.
     */
    clone(): DynamicConfig {
        return new DynamicConfig(this.items.map(item => JSON.parse(JSON.stringify(item))));
    }

    /**
     * Return a partial clone of this config that only contains domain default settings, removing the domain defaults
     * prefix from each key. This effectively translates instance config into a domain default config.
     */
    toDomainDefaults(): DynamicConfig {
        return new DynamicConfig(
            this.items
                .filter(item => item.key.startsWith(ConfigKeyDomainDefaultsPrefix))
                .map(item =>
                    JSON.parse(JSON.stringify({
                        ...item,
                        defaultValue: item.value,
                        key:          item.key.substring(ConfigKeyDomainDefaultsPrefix.length),
                    }))));
    }

    /**
     * Get config item by its key.
     */
    get(key: DomainConfigItemKey | InstanceConfigItemKey): TypedConfigItem {
        return this.byKey?.[key];
    }


    /**
     * Convert this config into a data model for a signal form: a key-indexed object of values.
     */
    toModel(): Record<string, ConfigItemValue> {
        return this.items.reduce(
            (rec, item) => {
                rec[item.key] = item.val;
                return rec;
            },
            {} as ReturnType<typeof this.toModel>);
    }

    /**
     * Update values of the items in this config from the provided data model.
     * @param model Data model with new item values.
     */
    updateFromModel(model: Record<string, ConfigItemValue>) {
        // Update values of items that are present in the model
        this.items.forEach(item => item.key in model && (item.val = model[item.key]));
    }

    /**
     * Create and return a schema for the data model generated by toModel().
     */
    buildSchema(): SchemaFn<ReturnType<typeof this.toModel>> {
        return path => {
            this.items.forEach(item => {
                const p = path[item.key];
                switch (item.datatype) {
                    case 'int':
                        required(p);
                        min(p as SchemaPath<number | null>, item.min ?? 0);
                        max(p as SchemaPath<number | null>, item.max ?? 2 ** 32);
                        break;
                    case 'url':
                        // Optional, the length is limited by the backend
                        Schemas.url(p as SchemaPath<string>, false);
                        maxLength(p as SchemaPath<string>, 255);
                        break;
                }
            });
        };
    }

    /**
     * Return an object whose keys are configuration items' keys and values are the items.
     */
    private getConfigByKey(items?: TypedConfigItem[]): typeof this.byKey {
        return items?.reduce(
            (acc, i) => {
                acc[i.key] = i;
                return acc;
            },
            {} as typeof this.byKey) || {};
    }

    /**
     * Return an object whose keys are configuration items' section keys and values are the item lists.
     */
    private getConfigBySection(items?: TypedConfigItem[]): typeof this.bySection {
        return items?.reduce(
            (acc, i) => {
                const sec = i.section || '';
                if (sec in acc) {
                    acc[sec].push(i);
                } else {
                    acc[sec] = [i];
                }
                return acc;
            },
            {} as typeof this.bySection) || {};
    }
}
