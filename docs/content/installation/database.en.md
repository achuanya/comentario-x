---
title: Database
description: Which databases Comentario supports, and how to choose one
weight: 20
tags:
    - installation
    - configuration
    - database
    - PostgreSQL
    - SQLite
    - SQLite3
    - upgrade
seeAlso:
    - /installation/requirements
    - /configuration/backend/secrets
---

Comentario requires a database for storing comments, users, domain configuration, user sessions etc. It supports two: **PostgreSQL** and **SQLite**.

<!--more-->

## Choosing a database

|                        | PostgreSQL                                   | SQLite                                    |
|------------------------|----------------------------------------------|-------------------------------------------|
| **Best for**           | Production use, websites of any size         | Trying out Comentario, low-traffic blogs  |
| **Runs as**            | Separate server                              | Part of Comentario, data in a local file  |
| **Transactions**       | Yes                                          | No                                        |
| **Supported versions** | [14 to 19](#supported-postgresql-versions)   | Built into Comentario                     |

If in doubt, choose PostgreSQL: the only way to switch to another database later is to [export your data and import it](/installation/migration/comentario#moving-a-domain-to-another-instance) into a new instance.

Whichever you choose, you tell Comentario about it in the [secrets configuration](/configuration/backend/secrets#db). Comentario creates the necessary tables on the first start, and updates them, if needed, when you upgrade to a newer version. Always back up the database before upgrading.

## PostgreSQL

[PostgreSQL](https://www.postgresql.org/) is a dedicated database server, which provides a production-grade persistent storage for systems of any scale, from single-user to those hosting millions of comments.

It doesn't matter where exactly this database is running — on the same machine, on another machine, in the cloud — as long as it's reachable by the Comentario server.

An important thing to consider, however, is the round-trip time to the PostgreSQL server. Any network latency will negatively impact the overall server performance, so it's a good idea to make sure the database network connection is as fast as possible.

### Supported PostgreSQL versions

Comentario supports:

* Every major PostgreSQL version [maintained by the PostgreSQL project](https://www.postgresql.org/support/versioning/), which is usually five years from its release;
* The most recently retired major version, for about six months after its end of life, to give you time to upgrade.

At the moment, that means the following versions:

| PostgreSQL version | End of life       | Supported by Comentario      |
|:------------------:|-------------------|------------------------------|
|       **19**       | November 19, 2031 | Yes                          |
|       **18**       | November 14, 2030 | Yes                          |
|       **17**       | November 8, 2029  | Yes                          |
|       **16**       | November 9, 2028  | Yes                          |
|       **15**       | November 11, 2027 | Yes                          |
|       **14**       | November 12, 2026 | Until about May 2027         |
|   13 and earlier   | Passed            | No                           |

*Supported* means that we test Comentario against this version, and fix problems that are specific to it.

Comentario doesn't enforce the server version: with an older PostgreSQL it logs a warning on startup, but may well keep working. We don't test against it, however, and any Comentario release may start using features it lacks.

Within a major version, always use the *latest minor version*, because it contains security updates and bug fixes.

### Database setup

You need to create a database and a user for Comentario beforehand. Comentario creates its tables itself, so the user must be allowed to create objects in the database. The simplest way to achieve that is to make that user the database owner:

```sql
create user comentario with password '<your password>';
create database comentario owner comentario;
```

Comentario also installs two extensions, `pgcrypto` and `uuid-ossp`. They come with PostgreSQL, but some Linux distributions ship them in a separate package, usually named `postgresql-contrib`. The database owner can install them without superuser privileges.

### Upgrading PostgreSQL

Upgrading to a new *minor* version, such as from 18.6 to 18.7, only takes replacing the PostgreSQL binaries (or the Docker image) and restarting the server.

A new *major* version, such as 19 after 18, can't read the data files of the previous one. This also applies to Docker: changing the image tag from `postgres:18` to `postgres:19` isn't enough, and the new server won't start on the old data. To upgrade:

1. Stop Comentario.
2. Back up the database.
3. Transfer the data, either by dumping it and restoring it into the new server, or using `pg_upgrade`. The [PostgreSQL documentation](https://www.postgresql.org/docs/current/upgrading.html) describes both methods.
4. Start Comentario, after updating its [secrets](/configuration/backend/secrets#db) if the database host, port, or credentials have changed.

If you use a managed PostgreSQL service or a Kubernetes operator, follow its own upgrade procedure instead.

## SQLite

SQLite is a file-based local storage mechanism that can simplify Comentario installation: the only thing you'll need is to [specify a location](/configuration/backend/secrets#db) for the SQLite3 file. SQLite itself is built into Comentario, so there's nothing to install or upgrade separately.

This option has, however, a number of shortcomings:

* It's **not scalable**: it will probably be okay for up to a few thousand comments, but beyond that the performance will degrade.
* It's **not transactional**: transaction support is disabled for SQLite3 because it's [incapable](https://github.com/mattn/go-sqlite3#faq) of handling concurrent write transactions. Enabling transactions would therefore result in intermittent, unpredictable DB operation failures, which would get worse as the system load increases.
    * As a consequence, the [audit log](/kb/audit-log) is **best-effort**: an action and its audit log entry can't be stored together, so an action may succeed without its entry if recording that fails (Comentario logs an error then).
* It's **not secure**: there's no duty separation and no role-based access control, for example, if you want to appoint a DB administrator.
* It's **less reliable**: in case of OS or system crash, the database may end up in a corrupt state.
* It's **not concurrent**: you can't look into the DB contents while Comentario is running.

That said, it's probably fine to use SQLite as a minimal option to try out Comentario, or even to use it for your (low traffic) personal blog.
