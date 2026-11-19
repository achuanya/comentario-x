---
title: Failed commenter login attempts before a CAPTCHA is required
description: domain.defaults.captcha.login.afterFailures
tags:
    - configuration
    - dynamic configuration
    - CAPTCHA
    - login
seeAlso:
    - /configuration/frontend/domain/extensions
    - domain.defaults.captcha.signup
    - auth.captcha.login.afterfailures
---

This [dynamic configuration](/configuration/backend/dynamic) parameter sets after how many failed login attempts logging in locally (with email and password) in the comments widget requires solving a CAPTCHA challenge.

<!--more-->

* Once an account has had this many failed attempts in a row (the default is `3`), every further login to it requires solving the challenge of the domain's CAPTCHA [extension](/configuration/frontend/domain/extensions), whether the password is right or not. The comments widget shows the challenge, if there's anything to show, when the server asks for it.
* If set to `0`, login never requires a challenge.

The setting has no effect until a CAPTCHA extension, such as [](/configuration/frontend/domain/extensions/proof-of-work) or [](/configuration/frontend/domain/extensions/turnstile), is enabled for the domain.

The count is kept per account, not per domain, and it's the same that [](auth.login.local.maxattempts) uses to lock an account. It goes back to zero at the first successful login. A challenge that isn't solved, or is solved wrong, doesn't count as a failed attempt. Attempts with an email that has no account can't be counted, so they never require a challenge.

Login in the Administration UI is set separately, by [](auth.captcha.login.afterfailures).

If the CAPTCHA provider can't be reached, or the extension's key is wrong, the login goes ahead without the challenge, so that nobody past the threshold is locked out until the provider is back. [](auth.login.local.maxattempts) still limits password guessing in the meantime.
