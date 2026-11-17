---
title: Require a CAPTCHA for user registration
description: auth.captcha.signup
tags:
    - configuration
    - dynamic configuration
    - administration
    - Administration UI
    - CAPTCHA
    - signup
seeAlso:
    - auth.captcha.provider
    - auth.captcha.passwordreset
    - domain.defaults.captcha.signup
---

This [dynamic configuration](/configuration/backend/dynamic) parameter controls whether registering a new user in the Administration UI requires solving a CAPTCHA challenge.

<!--more-->

* If set to `On` (the default), the user has to solve the challenge of the [Administration UI's CAPTCHA provider](auth.captcha.provider).
* If set to `Off`, no challenge is required.

The setting has no effect while no [provider](auth.captcha.provider) is selected.

Commenter registration in the comments widget is set separately, per domain, by [Require a CAPTCHA for commenter registration](domain.defaults.captcha.signup).
