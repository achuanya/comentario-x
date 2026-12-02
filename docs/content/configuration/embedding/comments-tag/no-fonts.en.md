---
title: 'Attribute: no-fonts'
description: The `no-fonts` attribute of the `<comentario-comments>` disables default fonts
tags:
    - configuration
    - comments
    - embedding
    - HTML
    - JavaScript
seeAlso:
    - ../comments-tag
    - css-override
---

The `no-fonts` attribute of the [comments tag](../comments-tag) allows to disable applying standard Comentario root font ([Source Sans Pro](https://github.com/adobe-fonts/source-sans)) in embedded comments.

<!--more-->

If set to `true`, no font will be applied so all comments will be rendered in the same fonts as the containing page.

In that case Comentario doesn't load its font stylesheet (`comentario-fonts.css`) at all, so the font faces aren't even declared on the page. This keeps a strict [Content Security Policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CSP) quiet: a `font-src` directive that doesn't permit the Comentario host would otherwise report a violation for every declared font face, even though none of them is used.

## Changing the value on-the-fly

This attribute is [reactive](../comments-tag#changing-attributes-on-the-fly): changing it on an already-embedded tag applies or removes the default font right away, without reloading the browser page:

```js
document.querySelector('comentario-comments').setAttribute('no-fonts', 'true');
```

This is a styling-only change: the only things fetched from the server are the font stylesheet and the font files, and only when turning the font on. No comment is re-rendered, and any comment being written or edited is left untouched.
