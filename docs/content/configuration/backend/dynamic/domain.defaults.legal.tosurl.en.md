---
title: Terms of Service URL
description: domain.defaults.legal.tosUrl
tags:
    - configuration
    - dynamic configuration
    - administration
    - legal
    - terms of service
seeAlso:
    - domain.defaults.legal.privacypolicyurl
    - domain.defaults.signup.enablelocal
    - /configuration/backend/static
---

This [dynamic configuration](/configuration/backend/dynamic) parameter sets the URL of the Terms of Service page that commenters are referred to when they sign up on a website embedding comments.

<!--more-->

It allows each [domain](/kb/domain) to have its own Terms of Service. Comentario uses the first value that isn't empty, in this order:

1. The value set in the domain's settings.
2. The value set here, in the global dynamic configuration.
3. The value of the [static configuration](/configuration/backend/static) option `tosUrl`.

The value must be an absolute URL starting with `https://` or `http://`, at most 255 characters long. It's empty by default, which means the static configuration applies.

This setting doesn't affect the Administration UI, which always links to the page given in the static configuration.
