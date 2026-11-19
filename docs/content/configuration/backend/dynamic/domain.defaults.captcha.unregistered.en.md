---
title: Require a CAPTCHA for unregistered comments
description: domain.defaults.captcha.unregistered
tags:
    - configuration
    - dynamic configuration
    - CAPTCHA
    - unregistered
seeAlso:
    - /configuration/frontend/domain/extensions
    - domain.defaults.captcha.signup
    - domain.defaults.captcha.login.afterfailures
---

This [dynamic configuration](/configuration/backend/dynamic) parameter controls whether submitting a comment [without registration](/configuration/frontend/domain/authentication) requires solving a CAPTCHA challenge.

<!--more-->

* If set to `On` (the default), the visitor has to solve the challenge of the domain's CAPTCHA [extension](/configuration/frontend/domain/extensions). The comments widget does that automatically on submit.
* If set to `Off`, no challenge is required.

The setting has no effect until a CAPTCHA extension, such as [](/configuration/frontend/domain/extensions/proof-of-work) or [](/configuration/frontend/domain/extensions/turnstile), is enabled for the domain. That is why it's on by default, existing domains included: enabling the extension is all it takes to protect the domain.

This setting only has an effect when commenting without registration is enabled for the domain. Comments by authenticated users never require a CAPTCHA.

If a third-party CAPTCHA provider can't be reached, the comment is still accepted, but held for [moderation](/configuration/frontend/domain/moderation), so that an outage doesn't silence your site.
