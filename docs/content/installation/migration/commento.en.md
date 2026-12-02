---
title: Migration from Commento(++)
description: How to migrate to Comentario from Commento and Commento++
weight: 200
tags:
    - Commento
    - Commento++
    - Commentoplusplus
    - installation
    - migration
    - upgrade
    - PostgreSQL
---

## Commento

Commento was once a popular open-source commenting system.

It is in fact a predecessor of Comentario, because Comentario 2.x started as a fork to Commento 1.8, reworking the user interface and the internals, but keeping the database structure intact.

<!--more-->

The fact that Comentario 2.x database was 100% compatible with Commento made the [migration](comentario#upgrading-from-2x) very easy: it was basically a drop-in replacement, which only required adjusting some server parameters. It made also a reverse migration possible.

{{< callout >}}
Comentario only supports direct migration from the latest available Commento release: **1.8.0**. More specifically, it expects exactly 30 database migrations installed.
{{< /callout >}}

### Comentario 3

The **version 3** of Comentario is a major step forward: it addresses many inconsistencies and limitations of Commento data model, which slowed down the development of the latter and made solving some issues nearly impossible.

The data model was developed from scratch, and all the constituent components had to be overhauled and rewritten.

We've done our best to make the migration transparent, keeping Comentario "plug-n-play." The database will be automatically migrated on first run.

Contrary to Comentario 2.x, it's a one-way ticket though; once migrated, the original database will be deleted. The only way to revert that is restoring a back-up copy made prior to migration.

## Commento++

Commento++ (a.k.a. Commentoplusplus) was another project stemming from Commento, which tried to resolve its most pressing problems and added some new functionality.

Since its database is very close to the original, it's also possible to directly migrate to Comentario from Commento++.

{{< callout >}}
Comentario only supports direct migration from the latest available Commento++ release: **1.8.7**. More specifically, it expects exactly 33 database migrations installed.
{{< /callout >}}

## Two ways to migrate

There are two ways to bring your data over from Commento or Commento++:

* [Migrating the database](#migrating-the-database): Comentario takes over the whole Commento database, with all its domains, users and settings.
* [Importing a Commento export](#importing-a-commento-export): the comments and commenters of a single domain are imported from an export file into a domain in Comentario. It works with any database, but transfers less data.

## Migrating the database

{{< callout "warning" "IMPORTANT" >}}
A direct database migration from Commento/Commento++ to Comentario is only possible if you're staying on the same database, i.e. PostgreSQL (the only option for Commento and Commento++).

Migration from PostgreSQL to SQLite can only be done by [importing a Commento export](#importing-a-commento-export). This path, however, will result in a data loss, since not everything gets exported.
{{< /callout >}}

### 1. Back up your data

{{< callout "warning" "VERY IMPORTANT" >}}
Always make a backup of your original database!
{{< /callout >}}

The migration can fail, go wrong, or wipe the original data. This is especially true due to the quirks of the original Commento data model.

### 2. Check your backup

{{< callout "warning" "ALSO VERY IMPORTANT" >}}
Make sure the backup you made can be restored. A non-restorable backup is as useless as a non-existent one.
{{< /callout >}}

### 3. Deploy Comentario

[Install](/installation) Comentario and [configure](/configuration/backend/static) it to connect to the same PostgreSQL database Commento used (or a copy of it).

The database should be automatically migrated on the first run. If everything goes smoothly, the server will just run without any error or warning message in the console.

And if you start it with the `-v` command-line switch, you should see lines like the following in the log (the number of migrations depends on the version you're installing):

```
2026-11-27 10:15:02.135 INFO  persistence | Connected to database version "PostgreSQL 18.1 ..."
2026-11-27 10:15:02.136 INFO  persistence | Discovered 12 database migrations in resources/db/postgres
2026-11-27 10:15:02.140 INFO  persistence | 0 migrations already installed
2026-11-27 10:15:02.410 INFO  persistence | Successfully installed 12 migrations
```

#### Named anonymous comments

Commento++ lets anonymous commenters give a name. Their comments are migrated as anonymous ones that keep the name, just like comments left by unregistered commenters in Comentario.

{{< details summary="Migrated with Comentario 3.20.1 or earlier?" class="spoiler spoiler-warning" >}}
Earlier versions merged all named anonymous commenters into a single user with the email `undefined`, named after one of them, and lost the names on the comments. Since the migration drops the Commento tables, the names can only be recovered from a backup of the original database.

To check whether your database is affected:

```sql
select count(*) from cm_comments c join cm_users u on u.id = c.user_created where u.email = 'undefined';
```

If it is, restore the Commento tables from the backup into a separate schema (`commento` below), and run the following, which matches each comment on its text and creation time:

```sql
update cm_comments c
    set user_created = '00000000-0000-0000-0000-000000000000',
        author_name = case when cr.name = 'undefined' then '' else substring(cr.name, 1, 63) end
    from commento.comments oc
    join commento.commenters cr on cr.commenterhex = oc.commenterhex and cr.provider = 'anon'
    where c.user_created = (select id from cm_users where email = 'undefined')
        and md5(c.markdown) = md5(oc.markdown) and c.ts_created = oc.creationdate;
```

Once no comment refers to the `undefined` user anymore, you can delete it in the Administration UI.
{{< /details >}}

### 4. Appoint a superuser

Comentario introduces the concept of [superuser](/kb/permissions/superuser): it's essentially an instance admin. Only superusers can manage (edit, ban, delete) other users and change configuration parameters. You'll definitely need at least one for your installation.

There are the following four ways to become a superuser:

1. Superuser privilege can be granted a user by another superuser. It can only work if you already have a superuser.
2. The *first local user* (i.e. one signing up with email and password) registered on the server automatically gets a superuser privilege.
3. Using the `--superuser=<ID-or-email>` [command-line switch](/configuration/backend/static) to turn a user into a superuser.
4. Updating the database directly with a UI tool or the following SQL statement:
```sql
update cm_users set is_superuser = true where email = 'YOUR@EMAIL';
```

Since you're migrating from Commento, you'd probably already have users, so you'll need to use the last two options.

### 5. Update your code snippet

Comentario is embedded on a web page as a [web component](https://developer.mozilla.org/en-US/docs/Web/API/Web_components), and not via a `<div>` tag like Commento.

In practice, it only means updating the code snippet you place on your web pages, replacing the `<div>` with `<comentario-comments>`. You can look the snippet up in the Administration console, under `Domain properties` ⇒ `Installation`, and it looks like this:

```html
<script defer src="https://example.com/comentario.js"></script>
<comentario-comments></comentario-comments>
```

If you used [`data-*` attributes](/configuration/embedding/comments-tag), you'll need to change those, too:

* Firstly, they now have to be put on the `<comentario-comments>` tag (not on the `<script>`).
* Secondly, the `data-` prefix should be removed.

There's one exception to the data attributes: `data-hide-deleted`, which Commento used to hide deleted comments, isn't supported by Comentario on the page level. Instead, you can switch off the [`Show deleted comments`](/configuration/backend/dynamic/domain.defaults.comments.showdeleted) setting, for all domains or for a specific one.

## Importing a Commento export

Instead of migrating the whole database, you can import the data of a single domain from a Commento or Commento++ export file. This works regardless of the database Comentario runs on, and leaves the original Commento installation intact.

### 1. Export the data from Commento

In the Commento dashboard, select the domain and start a data export in its `Export Data` section. Commento prepares the export in the background and emails you a link to download it once it's ready, so its email (SMTP) settings have to be configured. The downloaded file is a gzip-compressed JSON file.

### 2. Import the data into Comentario

1. [Log into Comentario](app://auth/login) as a domain owner or a [superuser](/kb/permissions/superuser).
2. Create a new domain, or select an existing one using the [Domain selector](/configuration/frontend/domain).
3. In the sidebar, click `Operations` and select `Import data`.
4. Select `Commento/Comentario` as the source format.
5. Select the file you downloaded in the previous step; there's no need to unpack it.
6. Click `Import`.
7. Once the import is complete, you'll get an overview with numbers of imported, skipped and failed items.

It's recommended to import a file only once: importing it repeatedly may have unintended effects.

### 3. Update your code snippet

Replace the Commento snippet on your pages with Comentario's, as described in [Update your code snippet](#5-update-your-code-snippet) above.

### What is and isn't transferred

A Commento export contains the domain's comments and the commenters who wrote them. Pages are created in Comentario from the paths of the comments, without titles. The domain's settings aren't part of the export, so the target domain has to be configured separately.

* **Comments** keep their text, their place in the thread, their creation time and their approval status: comments awaiting approval in Commento are pending in Comentario. Deleted comments are imported as deleted, without their text. The comment text is rendered anew from its Markdown, according to the domain's settings in Comentario, and is truncated to the domain's maximum comment length.
* **Anonymous comments** remain anonymous. Comments by Commento++'s named anonymous commenters keep the commenter's name, without a user account being created for them.
* **Votes**: each comment keeps its score, but the individual votes aren't transferred. As a result, users who voted for a comment in Commento can vote for it again in Comentario.
* **Roles**: imported users are added to the domain as commenters only; moderators need to be appointed again. Users who already have a role on the target domain keep it.
* **Users**: a commenter whose email address is already registered in Comentario is matched to that existing account. Otherwise a new *local* (password-based) account is created for them, without a password, so they will need to reset it (via the [`Forgot your password?`](app://auth/forgotPassword) link on the login page) before they can sign in. This includes commenters who signed in to Commento via a social provider: the export doesn't say which one, so they become local users.
* **Avatars and websites**: a new user gets the website from the export. Their avatar is fetched in the background from the avatar URL in the export, if there's one, or otherwise from Gravatar, if the [Gravatar integration](/configuration/backend/dynamic/integrations.usegravatar) is enabled.
