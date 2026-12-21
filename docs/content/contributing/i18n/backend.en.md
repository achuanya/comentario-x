---
title: Embedded and backend 
description: How to translate embedded comments and the backend parts
weight: 100
tags:
    - contributing
    - i18n
    - internationalisation
    - backend
    - embedding
seeAlso:
  - /configuration/embedding/comments-tag/lang
---

The *backend* (the server part) and the *embedded comment engine* share the same set of so-called *messages*, all of them located under `resources/i18n/` in the project root.

<!--more-->

You can see the list of available languages by logging into the Administration UI as a [superuser](/kb/permissions/superuser) and navigating to `Configuration` ⇒ `Static`: the section `Available UI languages` lists all installed translations.

Each translation is a text-based YAML file, providing a mapping between **Message ID** and **Message translation**. The file name must be a [RFC 5646 tag](https://datatracker.ietf.org/doc/html/rfc5646) of the target language, and its extension `yaml`. For example:

* `ru.yaml` for Russian
* `en.yaml` for English
* `en-gb.yaml` for British English
* `pt.yaml` for Portuguese (Portugal)
* `pt-br.yaml` for Brazilian Portuguese

Here's an example for English:

```yaml
# en.yaml
- {id: accountCreatedConfirmEmail, translation: Account is successfully created. Please check your email and click the confirmation link it contains.}
- {id: actionAddComment,           translation: Add Comment}
- {id: actionApprove,              translation: Approve}
- {id: actionCancel,               translation: Cancel}
```

And below is an example how the same messages look in Russian:

```yaml
# ru.yaml
- {id: accountCreatedConfirmEmail, translation: Аккаунт успешно зарегистрирован. Мы отправили вам емэйл, пожалуйста, подтвердите свой адрес, перейдя по содержащейся в нём ссылке.}
- {id: actionAddComment,           translation: Добавить комментарий}
- {id: actionApprove,              translation: Утвердить}
- {id: actionCancel,               translation: Отмена}
```

## Placeholders

Some messages have a blank in them that the application fills in — a user's name, a domain, a date. It's written as the name of the value in double curly braces, and it has to survive into the translation exactly as it is, spelling and capitalisation included:

```yaml
# en.yaml
- {id: helloName,    translation: 'Hello {{ .Name }}!'}
- {id: newCommentOn, translation: 'New comment on "{{ .Page }}"'}
```

```yaml
# ru.yaml
- {id: helloName,    translation: 'Привет, {{ .Name }}!'}
- {id: newCommentOn, translation: 'Новый комментарий на странице «{{ .Page }}»'}
```

The name says what goes there, so a translation is free to put it wherever the language needs it, and to use it more than once. A name that doesn't exist (e.g. a typo, or one invented for the translation) isn't an error the build catches: it shows up in the message as `<no value>`, so it's worth copying rather than retyping.

## Missing translations

A message missing from a translation falls back to its English (`en.yaml`) version. To see which messages a translation lacks, start the server with the `--log.missing-i18n` [option](/configuration/backend/static) and at least the `info` log level (e.g. `-v`): it lists the IDs of the missing messages for every language on startup. Without that option, only their count per language is logged, at the `debug` level.

## Process

If you'd like to contribute your own translation for a language that is missing, follow these steps:

1. [Fork](https://gitlab.com/comentario/comentario/-/forks/new) the Comentario repository.
2. Make a copy of an existing translation (`resources/i18n/en.yaml` is always the most complete one) into a new `resources/i18n/<language_tag>.yaml`.
3. Translate every message.
4. Modify the file `cypress/support/cy-utils.ts` by adding your new language spec to the constant `UI_LANGUAGES`, making sure to maintain alphabetical order of keys: it gets verified by the automated end-2-end tests.
5. Commit both files into your fork.
6. Make sure the build pipeline has finished successfully.
7. Submit a [Merge Request](https://docs.gitlab.com/ee/user/project/merge_requests/) for merging your changes into the `dev` branch.

## Using an AI agent

An AI coding agent (such as Claude Code, Codex, or Cursor) can do steps 2 to 4 for you, and can just as well complete an existing translation. Open your fork in the agent and give it the instructions below, with the target language filled in at the top.

{{< callout >}}
You need to speak the language you're contributing: please read through the whole translation before submitting it, because an agent can easily get the tone or the context of a short label wrong.
{{< /callout >}}

{{< details summary="Instructions for the AI agent" class="spoiler" >}}
```text
Translate Comentario's embedded comments and backend messages.

Target language: <LANGUAGE NAME AND RFC 5646 TAG, e.g. Italian, it>
Form of address: <FORMAL OR INFORMAL, if the language makes the distinction>

## Files

- Source: resources/i18n/en.yaml. It's the complete and authoritative list
  of messages. Don't change it.
- Target: resources/i18n/<tag>.yaml. If it doesn't exist, create it.
  If it does, only add the messages it lacks, and leave the existing ones
  alone; report those you believe are wrong instead of changing them.
- Before you start, read one or two existing translations into related
  languages to see how they handle short labels and terminology.

## Format

- One message per line, as in the source:
  - {id: actionCancel,                translation: 'Cancel'}
- Never translate or change an ID. Keep the order and the column alignment
  of en.yaml, and leave out its header comment.
- Put every translation in single quotes, and double any apostrophe
  inside it: 'Don''t have an account?'
- Save the file as UTF-8 with LF line endings. Write the actual
  characters, not escape sequences.

## Placeholders

- Copy placeholders such as {{ .Name }} exactly, including the case.
  Never translate, rename, add, or drop one.
- Move a placeholder to wherever the grammar needs it.
- There are no plural forms: a message with a number in it, such as
  {{ .count }}, has only one translation. Word it so that it reads well
  with any number.

## Wording

- Translate the meaning, not word for word. Use the terms that popular
  websites and apps use in the target language.
- The ID tells you the context: action* and btn* are buttons or links,
  field* and label* are form labels, dlgTitle* are dialog titles, status*
  are comment or user statuses, audit* are audit log entries, and
  notification* are parts of emails. When it isn't clear, search for the ID
  in embed/src, internal, and resources/templates.
- Keep buttons and labels short: they have little room.
- Use the same term for the same thing everywhere (comment, moderator,
  domain, reply), and the same form of address throughout.
- Follow the capitalisation and punctuation rules of the target language.
  Don't copy English title case.
- Don't translate Comentario, CAPTCHA, RSS, or SSO.
- signUpAgreeTo, signUpAgreeTerms, signUpAgreeAnd, and
  signUpAgreePrivacyPolicy are shown in this order as a single sentence,
  so they have to read well together.

## New language only

- Add the language to the UI_LANGUAGES constant in
  cypress/support/cy-utils.ts. The key is the tag in its canonical case
  (e.g. pt-BR), the value is 'native name (English name)'. Keep English
  first and the rest in alphabetical order of keys. Both names must match
  what Go's golang.org/x/text/language/display package returns for the tag:
  display.Self.Name(tag) and display.English.Languages().Name(tag).
- If it's a regional or script variant (e.g. en-GB), also check the fallback
  languages in cypress/e2e/api/embed.cy.ts: some may now resolve to it.

## Checks

Verify all of the following, and fix whatever fails:

1. The file is valid YAML.
2. It has exactly the same set of IDs as en.yaml, without duplicates.
3. Every message has the same placeholders as its English counterpart.
4. The backend compiles: go build -o build/comentario

Don't change any other files, and don't commit anything. When done, list
the messages whose translation you're unsure about, for a human to review.
```
{{< /details >}}
