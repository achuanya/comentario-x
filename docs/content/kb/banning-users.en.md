---
title: Banning users
description: How to shut a user out of Comentario, and let them back in
tags:
    - user
    - ban
    - moderation
    - administration
    - Administration UI
    - superuser
seeAlso:
    - permissions/superuser
    - permissions/roles
    - audit-log
---

**Banning** a user shuts them out of the entire Comentario instance: a banned user can no longer sign in, neither to the Administration UI nor on any website with comments. Banning is reversible, and **unbanning** lets the user back in with their account as it was.

<!--more-->

Banning is a [superuser](/kb/permissions/superuser) privilege, as it affects the user across all domains. Domain owners and moderators have [other means](#alternatives-to-a-ban) at their disposal.

## What a ban does

* **Signing in is refused**, with every authentication method: email and password, social login, and SSO. Each attempt is recorded in the [audit log](/kb/audit-log) as a *Denied* sign-in.
* **Existing sessions stop working** right away: wherever the user is signed in, their next request is refused.
* **The account can't be re-registered**: the user's email address remains taken, so they can't simply sign up again with it.
* **Everything else stays**: the user's profile, domain roles, and, unless you choose otherwise, their comments, which remain visible on your websites.

A banned user is marked with a <span class="badge rounded-pill bg-warning border border-danger text-danger small p-1">Banned</span> badge in the user lists, and the user's properties tell when they were banned.

{{< callout >}}
A ban applies to the account. If a domain allows [commenting without registration](/configuration/frontend/domain/authentication), a banned person can still comment there unregistered, like any visitor — and such comments are subject to the domain's [moderation rules](/configuration/frontend/domain/moderation).
{{< /callout >}}

## Banning a user

1. Open **Users** in the sidebar of the Administration UI and click the user.
2. Click **Ban user**.
3. In the confirmation dialog, optionally choose what to do with the user's comments, on all domains:
    * **Delete all user's comments** marks them deleted. Their text is removed, but they remain in the comment tree as placeholders, so that replies to them stay in place (whether deleted comments are shown at all depends on the [domain setting](/configuration/backend/dynamic/domain.defaults.comments.showdeleted)).
    * **Permanently delete all comments, including replies**, in addition, removes them from the database altogether, *along with all replies to them*, including those written by other users.
4. Confirm.

You can't ban yourself, nor Comentario's system accounts.

{{< callout "warning" >}}
Comment deletion can't be undone, by unbanning or otherwise. Permanent deletion is also the only option that removes other people's replies; use it for outright spam rather than for an argument that got out of hand.
{{< /callout >}}

## Unbanning a user

Click **Unban user** in the user's properties and confirm. The user can sign in again right away, with their account, roles, and settings as they were before the ban.

A ban only refuses the user's sessions, it doesn't end them: sessions that haven't expired in the meantime work again after unbanning. If you'd rather have the user sign in anew — for instance, because the account may have been compromised — click **Expire all sessions** in the user's properties as well.

Comments deleted along with the ban stay deleted.

## Keeping track

Every ban and unban is recorded in the [audit log](/kb/audit-log) (actions `user.ban` and `user.unban`), along with the superuser who did it, the comment deletion options chosen, and the number of comments deleted. The user's sign-in attempts during the ban show up there, too, as denied ones.

These entries are visible to superusers only: neither the banned user nor the owners of the domains they're a member of can see them.

## Banning or deleting?

[Deleting](/legal/account-removal) a user removes the account for good, and [scrubs](/kb/audit-log#deleted-users) their name and email from the audit log. That's the right thing for a user who asks to be forgotten, but not for an abuser:

* a deleted user's email address becomes free, so they can sign up again with it;
* you lose track of who they were.

A ban keeps both the account and its history, so it's the better choice whenever you want to keep someone out. It's also reversible, in case you change your mind.

## Alternatives to a ban

A ban is an instance-wide measure. Within a single domain, owners can choose milder ones:

* **Make the user Read-only** on the domain, in the *Domain users* section: they can still read comments and sign in, but no longer write comments there (see [roles](/kb/permissions/roles#read-only)).
* **Moderate their comments**, by rejecting or deleting them, or tighten the domain's [moderation rules](/configuration/frontend/domain/moderation) so that comments are held for approval.
* **Ask a superuser** to ban the user when they're a problem beyond a single domain.
