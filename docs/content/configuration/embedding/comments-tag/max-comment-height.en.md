---
title: 'Attribute: max-comment-height'
description: The `max-comment-height` attribute of the `<comentario-comments>` tag limits the displayed height of long comments
tags:
    - configuration
    - comments
    - embedding
    - HTML
    - JavaScript
seeAlso:
    - ../comments-tag
    - max-level
    - /configuration/backend/dynamic/domain.defaults.comments.text.maxlength
---

The `max-comment-height` attribute of the [comments tag](../comments-tag) limits the height of displayed comments. The rest of a longer comment is hidden behind a `Read more` button.

<!--more-->

The value is a number of pixels, with or without the `px` suffix. Other CSS units aren't supported. The default is `300px`, which is also used when the value is invalid.

Set it to `0` to turn clipping off and always show comments in full:

```html
<comentario-comments max-comment-height="0"></comentario-comments>
```

The limit applies to the comment text only, not to the author's name, the buttons, or the replies. Comments exceeding it by just a line or two are still shown in full.

## When comments are shown in full

Regardless of the limit, a comment is expanded automatically when:

* the page is opened using a direct link to that comment;
* it has just been added by the current user;
* it's pending moderation, and the current user is a moderator;
* the browser navigates to something in its hidden part, for example a link focused with the `Tab` key.

A comment expanded by the user is collapsed again when the [comment tree](/kb/comment-tree) is re-rendered, such as on changing the sort order. Comments are always printed in full.

## Changing the value on-the-fly

This attribute is [reactive](../comments-tag#changing-attributes-on-the-fly): changing it on an already-embedded tag re-renders the comments right away, without reloading the browser page:

```js
document.querySelector('comentario-comments').setAttribute('max-comment-height', '600px');
```

{{< callout >}}
Re-rendering the tree does close a reply or edit editor opened inside it, discarding its text, just like changing the comment sort order does. The editor for a new top-level comment isn't affected.
{{< /callout >}}

This attribute only affects how comments are displayed. To limit the length of comments users can submit, use the [maximum comment length](/configuration/backend/dynamic/domain.defaults.comments.text.maxlength) setting.
