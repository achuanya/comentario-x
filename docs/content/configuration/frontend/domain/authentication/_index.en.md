---
title: Authentication
description: Authentication domain settings
weight: 20
tags:
    - configuration
    - frontend
    - Administration UI
    - domain
    - authentication
    - local authentication
    - anonymous
    - unregistered
    - Apple
    - Facebook
    - GitHub
    - GitLab
    - Google
    - Twitter
    - X
    - OIDC
    - OpenID Connect
    - SSO
    - Single Sign-On
seeAlso:
    - /configuration/frontend/domain
    - /configuration/idps/apple
    - /configuration/idps/facebook
    - /configuration/idps/github
    - /configuration/idps/gitlab
    - /configuration/idps/google
    - /configuration/idps/twitter
    - /configuration/idps/oidc
---

The `Authentication` tab of the `Edit domain` page allows to configure commenter authentication options for the domain.

<!--more-->

These options include:

* Commenting without registration (optionally [requiring a name](/configuration/backend/dynamic/domain.defaults.login.unregistered.requirename), and protected by a [CAPTCHA](/configuration/backend/dynamic/domain.defaults.captcha.unregistered) when the domain has one)
* Local (password-based), with a [CAPTCHA](/configuration/backend/dynamic/auth.captcha.login.afterfailures) required after a number of failed login attempts: the domain's own, or proof of work if it has none
* Social login via external identity providers:
    * [Apple](/configuration/idps/apple)
    * [Facebook](/configuration/idps/facebook)
    * [GitHub](/configuration/idps/github)
    * [GitLab](/configuration/idps/gitlab)
    * [Google](/configuration/idps/google)
    * [X (Twitter)](/configuration/idps/twitter)
    * Any configured [OIDC](/configuration/idps/oidc) provider
* [Single Sign-On](sso)
