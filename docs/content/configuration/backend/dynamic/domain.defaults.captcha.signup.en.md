---
title: Require a CAPTCHA for commenter registration
description: domain.defaults.captcha.signup
tags:
    - configuration
    - dynamic configuration
    - CAPTCHA
    - signup
seeAlso:
    - /configuration/frontend/domain/extensions
    - domain.defaults.captcha.unregistered
    - auth.captcha.signup
---

This [dynamic configuration](/configuration/backend/dynamic) parameter controls whether registering a new commenter account locally (with email and password) in the comments widget requires solving a CAPTCHA challenge.

<!--more-->

* If set to `On` (the default), the visitor has to solve the challenge of the domain's CAPTCHA [extension](/configuration/frontend/domain/extensions). The comments widget does that automatically on submit.
* If set to `Off`, no challenge is required.

The setting has no effect until a CAPTCHA extension, such as [Proof of work](/configuration/frontend/domain/extensions/proof-of-work) or [Cloudflare Turnstile](/configuration/frontend/domain/extensions/turnstile), is enabled for the domain. That is why it's on by default, existing domains included: enabling the extension is all it takes to protect the domain.

This setting only has an effect when [local commenter registration](/configuration/backend/dynamic/domain.defaults.signup.enablelocal) is enabled for the domain. Registration in the Administration UI is set separately, by [Require a CAPTCHA for user registration](auth.captcha.signup).

If the CAPTCHA provider can't be reached, registration fails with a message to try again later.
