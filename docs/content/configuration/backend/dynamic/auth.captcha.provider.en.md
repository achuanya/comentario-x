---
title: CAPTCHA provider for Administration UI
description: auth.captcha.provider
tags:
    - configuration
    - dynamic configuration
    - administration
    - Administration UI
    - CAPTCHA
    - signup
seeAlso:
    - auth.captcha.signup
    - auth.captcha.passwordreset
    - auth.captcha.login.afterfailures
    - auth.captcha.pow.maxnumber
    - /configuration/frontend/domain/extensions
---

This [dynamic configuration](/configuration/backend/dynamic) parameter selects the CAPTCHA that protects the Administration UI's own pages from bots.

<!--more-->

The Administration UI belongs to no domain, so the domains' CAPTCHA [extensions](/configuration/frontend/domain/extensions) don't apply to it. It has a CAPTCHA of its own, which can be:

* `None` (the default): no CAPTCHA.
* `Proof of work (built in)`: the self-hosted [proof of work](/configuration/frontend/domain/extensions/proof-of-work), which needs no keys. Its difficulty is set by [](auth.captcha.pow.maxnumber).
* [](/configuration/frontend/domain/extensions/turnstile), [](/configuration/frontend/domain/extensions/hcaptcha), [](/configuration/frontend/domain/extensions/recaptcha2), or [](/configuration/frontend/domain/extensions/recaptcha3). These use the site key and the secret configured in the [secrets](/configuration/backend/secrets), which must list Comentario's own hostname. A provider can't be selected without them, or when it's disabled in the secrets.

Which pages require a CAPTCHA is set by [](auth.captcha.signup), [](auth.captcha.passwordreset), and, for logging in to an account that has had a number of failed attempts, [](auth.captcha.login.afterfailures). All of them are on by default, so selecting a provider is all it takes. Login is protected even with no provider selected: it falls back to proof of work.

Choosing a provider also affects the accounts created in the Administration UI, which can sign in on any domain: until the Administration UI's registration is protected, a bot can bypass a domain's CAPTCHA by registering there.
