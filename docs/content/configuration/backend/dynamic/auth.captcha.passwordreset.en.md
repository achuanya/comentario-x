---
title: Require a CAPTCHA for password reset requests
description: auth.captcha.passwordReset
tags:
    - configuration
    - dynamic configuration
    - administration
    - Administration UI
    - CAPTCHA
seeAlso:
    - auth.captcha.provider
    - auth.captcha.signup
---

This [dynamic configuration](/configuration/backend/dynamic) parameter controls whether requesting a password reset email in the Administration UI requires solving a CAPTCHA challenge.

<!--more-->

* If set to `On` (the default), the user has to solve the challenge of the [Administration UI's CAPTCHA provider](auth.captcha.provider).
* If set to `Off`, no challenge is required.

Anyone can request a password reset for any email address, over and over, and every request sends an email. The CAPTCHA keeps bots from using it to flood a mailbox.

The setting has no effect while no [provider](auth.captcha.provider) is selected.
