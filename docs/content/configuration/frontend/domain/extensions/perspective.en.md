---
title: Perspective
description: Perspective extension
tags:
    - configuration
    - frontend
    - Administration UI
    - domain
    - extension
    - spam
    - toxicity
    - Perspective
---

The **Perspective** extension uses the [Perspective API](https://perspectiveapi.com/) service for checking comments for spam or toxic content.

<!--more-->

{{< callout "warning" "Perspective is shutting down" >}}
The Perspective API [will only remain active until December 31, 2026](https://perspectiveapi.com/). After that date this extension can't check comments anymore.

Comentario doesn't hold a comment for moderation when a check fails, so comments on domains relying on this extension **will be published unchecked**, unless another extension or a [moderation rule](/configuration/frontend/domain/moderation) holds them. See [below](#preparing-for-the-shutdown) for what you can do.
{{< /callout >}}

The extension supports all available [production attributes](https://developers.perspectiveapi.com/s/about-the-api-attributes-and-languages).

## Configuration

* Parameters names use camelCased attribute names.
* If a specific attribute is not mentioned in the configuration, it won't be requested from the service.
* A threshold is a number from 0 to 1. A threshold of 1 turns the attribute off, as if it wasn't mentioned.
* A comment will be flagged if *any* of the thresholds was exceeded.

Consult Perspective docs to learn more about attributes and supported languages.

| Key              | Description                                                                                                             | Default value |
|------------------|-------------------------------------------------------------------------------------------------------------------------|:-------------:|
| `apiKey`         | Perspective API key                                                                                                     |               |
| `toxicity`       | Threshold for flagging a rude, disrespectful, or unreasonable comment.                                                  |      0.5      |
| `severeToxicity` | Threshold for flagging a very hateful, aggressive, disrespectful comment.                                               |      0.5      |
| `identityAttack` | Threshold for flagging a negative or hateful comment targeting someone because of their identity.                       |      0.5      |
| `insult`         | Threshold for flagging an insulting, inflammatory, or negative comment towards a person or a group of people.           |      0.5      |
| `profanity`      | Threshold for flagging a comment containing swear words, curse words, or other obscene or profane language.             |      0.5      |
| `threat`         | Threshold for flagging a comment with an intention to inflict pain, injury, or violence against an individual or group. |      0.5      |

## Preparing for the shutdown

There's no drop-in replacement for this extension. If your domain relies on it, do the following before December 31, 2026:

1. Review the domain's [moderation settings](/configuration/frontend/domain/moderation). For example, you can require approval for comments by unregistered or new users, or for those containing links.
2. If spam is your main concern, consider enabling another [extension](/configuration/frontend/domain/extensions): a spam checking or a CAPTCHA one. Note that they don't detect toxic comments the way Perspective does.
3. Disable the Perspective extension.

If you run a Comentario instance, you can also make the extension unavailable to all domains by setting `extensions.perspective.disable` to `true` in the [secrets config](/configuration/backend/secrets).
