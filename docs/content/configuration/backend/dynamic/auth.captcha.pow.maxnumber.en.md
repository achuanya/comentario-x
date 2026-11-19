---
title: Proof-of-work CAPTCHA difficulty
description: auth.captcha.pow.maxNumber
tags:
    - configuration
    - dynamic configuration
    - administration
    - Administration UI
    - CAPTCHA
seeAlso:
    - auth.captcha.provider
    - /configuration/frontend/domain/extensions/proof-of-work
---

This [dynamic configuration](/configuration/backend/dynamic) parameter sets the difficulty of the [proof-of-work](/configuration/frontend/domain/extensions/proof-of-work) challenges protecting the Administration UI.

<!--more-->

The value is the largest number the secret number of a challenge is picked from. The browser tries the numbers one by one, so solving takes half as many hashes on average, and up to this many at most.

* The default, `100000`, takes a phone about a second.
* The minimum is `1000`, the maximum `10000000`.

Raising the difficulty makes each protected action costlier for a bot, and slower for a human too. A change applies to the challenges issued from then on, without a restart, which makes it something to turn up while under attack.

The setting only applies when the [](auth.captcha.provider) is `Proof of work`. The difficulty for a domain is set in its [](/configuration/frontend/domain/extensions/proof-of-work#configuration) extension.
