---
title: Failed login attempts before a CAPTCHA is required
description: auth.captcha.login.afterFailures
tags:
    - configuration
    - dynamic configuration
    - administration
    - Administration UI
    - CAPTCHA
    - login
seeAlso:
    - auth.captcha.provider
    - auth.login.local.maxattempts
    - domain.defaults.captcha.login.afterfailures
---

This [dynamic configuration](/configuration/backend/dynamic) parameter sets after how many failed login attempts logging in to the Administration UI with an email and password requires solving a CAPTCHA challenge.

<!--more-->

* Once an account has had this many failed attempts in a row (the default is `3`), every further login to it requires solving the challenge of the [](auth.captcha.provider), whether the password is right or not. The login page shows the challenge when the server asks for it.
* If set to `0`, login never requires a challenge.

The setting has no effect while no [provider](auth.captcha.provider) is selected.

The count is the same that [](auth.login.local.maxattempts) uses to lock an account, and it goes back to zero at the first successful login. A challenge that isn't solved, or is solved wrong, doesn't count as a failed attempt. Keeping this setting below the lockout limit makes guessing passwords costly long before the account gets locked, which lets you raise the lockout limit, or turn the lockout off, so that nobody can lock a user out just by entering wrong passwords.

Attempts with an email that has no account can't be counted, so they never require a challenge.

If the provider can't be reached, or its keys are missing or wrong in the secrets, the login goes ahead without the challenge. That way a problem with the CAPTCHA never locks anybody out, including the superusers who would have to fix it; the lockout still limits password guessing in the meantime.

Login in the comments widget is set separately, per domain, by [](domain.defaults.captcha.login.afterfailures).
