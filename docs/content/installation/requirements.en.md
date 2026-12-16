---
title: Requirements
description: What is required for running Comentario
weight: 10
tags:
    - configuration
    - database
    - PostgreSQL
    - SQLite
    - SQLite3
    - Linux
    - Alpine Linux
    - ARM
---

Please read this first: this page explains what you'll need to *self-host* a Comentario instance.

<!--more-->

If you're interested in *building* Comentario from the source code, please refer to [](/installation/building).

## Database

Comentario requires a database for storing its data. There are two options:

* **PostgreSQL**, version **14** or later: recommended for production use.
* **SQLite**: a local file, good enough for trying out Comentario or for a low-traffic website.

See [](/installation/database) for a comparison, the PostgreSQL version support policy, and setup details.

## Comentario server

The Comentario server, or the *backend*, currently supports the following architectures:
* `linux_amd64` (Linux x86_64, 64-bit).
* `linux_arm64` (Linux AArch64/ARMv8, 64-bit).
* `linux_armv6` (Linux ARMv6, 32-bit).

Each of these architectures is built twice:
* Statically linked;
* Dynamically linked.

The above flavours are assembled into a number of [binary packages](binary-package) and tarballs: see the [Releases](https://gitlab.com/comentario/comentario/-/releases) page for available artifacts.

There are also two official [Docker builds](/installation/docker-image):
* Based on **Alpine Linux** and containing a statically-linked binary;
* Based on **Ubuntu**, with a dynamically-linked binary.

### C library

A **statically-linked** binary has no runtime dependencies, so it runs on any Linux of a supported architecture.

A **dynamically-linked** binary, as well as the `.deb` and `.rpm` packages, which contain one, requires [glibc](https://www.gnu.org/software/libc/) **2.34** or later on all architectures. This includes, for example:

* Ubuntu 22.04 and later;
* Debian 12 and later;
* RHEL, Rocky Linux, and AlmaLinux 9 and later;
* Fedora 35 and later.

On an older system (such as Ubuntu 20.04, Debian 11, or RHEL 8) use the statically-linked binary or a [Docker image](/installation/docker-image), which brings its own C library. The binary packages declare this requirement, so the package manager will refuse to install them on such a system.

It's also possible to run Comentario on any other Linux variant (such as Debian, Fedora, or Gentoo), as well as to link it dynamically against `libc` or `musl` (see [](/installation/building)), but you'll need to figure that out yourself.
