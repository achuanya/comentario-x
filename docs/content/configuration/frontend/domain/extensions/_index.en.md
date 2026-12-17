---
title: Extensions
description: Extensions domain settings
weight: 40
tags:
    - configuration
    - frontend
    - Administration UI
    - domain
    - extension
    - spam
    - toxicity
    - moderation
    - CAPTCHA
seeAlso:
    - /configuration/frontend/domain
    - /configuration/frontend/domain/moderation
    - /configuration/backend/secrets
---

The `Extensions` tab of the `Edit domain` page provides configuration for domain extensions. **Extensions** are services that protect the domain from unwanted content and bots.

<!--more-->

There are two kinds of extensions:

* **Spam and toxicity checking** extensions inspect comments for spam or toxic content (such as insults or threats), using an external service. Any number of them can be enabled at a time.
* **CAPTCHA** extensions make a visitor solve a challenge before performing an action a bot could perform without an account, such as commenting without registration. Only one CAPTCHA extension can be enabled at a time: turning one on turns the others off. Which actions require a CAPTCHA is set in the domain's [configuration](/configuration/backend/dynamic/domain.defaults.captcha.unregistered).

## Configuration

* Extension configuration is provided per-domain, in the form of linebreak-separated `key=value` pairs.
* Empty lines and lines starting with a `#` are ignored.
* An extension can be enabled for the domain unless it's explicitly disabled in the [static system configuration](/configuration/backend/secrets).
* The configuration is checked when you save the domain: every key must be one the extension supports, given at most once, and a number must lie within the range the extension allows. A key with an empty value (such as `apiKey=`) is left unset.
* Only the domain's owners and superusers can see the configuration. Secret values, such as API keys, are always shown hidden as `********`. Leave a hidden value as it is to keep it, or replace it to set a new one. When you clone a domain, its hidden values are cleared, so enter them again for the new domain.

Also, an extension relying on an external service typically needs an API key registered on that service. The API key can be provided in two ways:

* Globally, in the [secrets config](/configuration/backend/secrets).
* Locally (per-domain), in the extension configuration field: as the `apiKey` value for a spam checking extension, or as the `siteKey` and `secret` values for a CAPTCHA one.

{{< warning >}}
A spam checking extension won't be used if neither global nor local API key is provided. A CAPTCHA extension can't be enabled without a key: the domain can't be saved until both `siteKey` and `secret` are provided.
{{< /warning >}}

{{< warning >}}
The service behind the [Perspective](perspective) extension shuts down on December 31, 2026. After that date it won't check comments anymore.
{{< /warning >}}

All other parameters are extension-specific, read the corresponding extensions documentation for details.

## Available extensions

Comentario supports the following extensions.
