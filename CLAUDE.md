# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Conventions

* **Never commit.** Committing is the user's job alone: do not run `git commit`, `git push`, `git tag`, `git merge`, `git rebase`, or anything else that writes to the repository history or the remote — not on your own initiative, and not as a "finishing touch" after a change. Make the changes in the working tree, report what you did, and leave staging and committing to the user; also propose a commit message. The only exception is an explicit, in-the-moment instruction from the user to commit something specific.
* Commit messages are prefixed by area: `be:`, `fe:`, `e2e:`, `i18n:` etc.
* Don't specify Co-Authored-By, Claude-Session or a similar header.
* In frontend (Vitest) and embed (Jest) unit tests, write table-driven tests with `it.each([...])('does something: $name', ({value, want}) => {...})` rather than by calling `it()` from a `forEach()` over the cases. Cypress specs run on Mocha, which has no `it.each()`: keep using `forEach()` there.

## What this is

Comentario is an open-source web comment engine: a Go backend serving a REST API, an embeddable comment widget (`embed`), an Angular admin UI (`frontend`), and a Hugo documentation site (`docs`). The three JS/TS parts are Yarn 4 workspaces; all build output lands in `build/`.

## Commands

### Backend (Go 1.27)

```bash
go generate            # Regenerate go-swagger server code (deletes & recreates internal/api/models and internal/api/restapi/operations)
go build -o build/comentario
go test ./...          # All unit tests
go test ./internal/svc -run TestSomeName   # Single test
go vet ./...
test -z "$(go fmt ./...)"   # CI fails on formatting issues
```

### Frontend workspaces (Yarn 4, run from repo root)

```bash
yarn install --immutable
yarn generate          # Regenerate the Angular API client (frontend/generated-api) from swagger.yml
yarn build             # Build all workspaces (dev config); build:prod for production
yarn lint              # ESLint over the whole repo in one pass (frontend, embed, Cypress) via the root eslint.config.mjs
yarn test              # All workspace unit tests (frontend: vitest via `ng test`; embed: jest via gulp)
yarn start             # Frontend watch build (ng build --watch) — output is served by the Go backend, there is no ng dev server
yarn workspace comentario-embed run test        # Embed tests only
yarn workspace comentario-frontend run test     # Frontend tests only
```

The `docs` workspace requires Hugo. It compiles the styles with Dart Sass, which Hugo looks for on `PATH`: run it through the workspace's scripts or `yarn workspace comentario-docs exec hugo`, where `sass` is that of the workspace's `sass-embedded` dependency. The one in `node_modules/.bin` may be the JS build, which Hugo can't use, so the workspace must never depend on the `sass` package itself. Its `test` builds the site with the fixture in `docs/test/ext` laid over it (`--environment=test`) to exercise the extension slot: fragments under `content/_ext/<page path>/` are spliced into that page by `layouts/partials/ext/` (at the end, or with `after: <heading ID>` at the end of that heading's part), and `data/ext/seeAlso.yaml` extends a page's `seeAlso`. The slot is empty in the site itself. A Markdown link with the `app://` scheme (`[Profile](app://manage/account/profile)`, the app path without the language) leads into the Comentario instance at `params.comentarioBaseUrl`, in the page's language, and is plain text while that's empty, as it is in the site itself; link only pages every signed-in user can open.

The frontend and the embed widget share one output directory: `ng build` recreates `build/frontend/`, wiping the widget's `comentario.js` that the embed workspace put there. Always rebuild with `yarn build` (all workspaces) before running Cypress; the single-workspace build is only good for a quick type check. Mass "Expected to find element: `.comentario-root`" failures mean exactly this — check `curl -sf -o /dev/null -w '%{http_code}' http://localhost:8080/comentario.js`.

### End-to-end tests (Cypress)

```bash
./scripts/e2e-backend  # Builds backend + e2e plugin + relay, (re)starts PostgreSQL and the test site via docker compose, runs the server on :8080 in e2e mode
yarn cy                # Open Cypress interactively (Chrome)
yarn cy:ci             # Headless run
```

Useful `e2e-backend` flags: `-B` skip build, `-D` skip DB restart, `-G` skip OpenAPI generation, `-E` run without e2e mode, `-d` enable DB debug logging, `-s <file>` use another secrets file instead of the stock `resources/k8s/secrets.postgres.yaml` (the specs expect the stock one: no instance-level API keys); anything after `--` is passed on to the backend. E2e mode loads the `comentario-e2e.so` Go plugin (`e2e/plugin/`), which stubs the mailer and reseeds the DB from `db-seed.sql`; the relay proxies :8000 to the dockerized test site that hosts pages embedding the widget. E2e mode also serves the e2e console at `http://localhost:8080/e2e/` (`e2e/plugin/console.html`, embedded in the plugin): a page for driving the e2e API by hand, reading back the current state via `GET /e2e/state`, and inspecting sent mails and webhook deliveries. Specs live in `cypress/e2e/{api,embed,frontend}`; run a single spec with `npx cypress run --spec <path>`.

## API-first code generation

The single source of truth for the API is `resources/swagger/swagger.yml`. Two generators consume it:

1. `go generate` → go-swagger server: models in `internal/api/models`, operations in `internal/api/restapi/operations`. Handwritten handler implementations live in `internal/api/restapi/handlers` and are wired up in `internal/api/restapi/configure_comentario.go`.
2. `yarn generate` → `typescript-angular` client in `frontend/generated-api`.

After any change to `swagger.yml`, run both. Never hand-edit generated directories.

## Backend architecture

- `comentario_server.go` is the entry point; it embeds `resources/i18n` (translations), `resources/db` (SQL migrations for both `postgres` and `sqlite3` — a schema change needs both variants), and `resources/templates`.
- `internal/svc` is the service layer, accessed via the `svc.Services` singleton manager (`internal/svc/manager.go`). Services cover comments, domains, users, auth, mail, stats, import/export, websockets ("live update"), etc.
- `internal/persistence` handles DB access/migrations; PostgreSQL and SQLite are both supported.
- `internal/intf` holds the service interfaces the rest of the backend depends on (`e2e_intf.go` covers the e2e-mode hooks); `internal/util` holds shared helpers.
- `internal/config` holds static (CLI/env) config and secrets (YAML file, see `resources/k8s/secrets.*.yaml`); `internal/data/dyn_config.go` holds dynamic (DB-stored, UI-editable) config.
- `extend/` is the plugin API (`extend/intf` the interfaces, `extend/plugin` the plugin-facing types): Comentario supports Go plugins (`-buildmode=plugin`) that hook into events and can serve their own UI; `e2e/plugin` is an in-repo example, and `e2e/relay` the test-site proxy. **This API is experimental and not for public use** — it is not published, documented, or covered by any compatibility promise, and may change or be removed without notice. Treat it as internal: don't present it to users as a supported extension point, and don't hold back a change to it for backwards-compatibility reasons.

## Frontend architecture

- Angular 22. `frontend/app/_modules/manage` is the admin UI ("Administration UI"); other modules: `auth`, `plugin` (hosts plugin-provided UI), `tools`. `manage` and `auth` are still NgModule-based with their own routing modules; the rest is standalone components. `_directives`, `_guards`, `_models`, `_services`, `_testing`, `_utils` at the app root are shared.
- The generated API client (`frontend/generated-api`) provides all backend communication.
- The codebase is using exclusively Angular signal forms; reusable signal-form validation schemas live in `frontend/app/_utils/schemas.ts`.
- The frontend is built with `@angular/localize` i18n (one build per language under `build/frontend/<lang>/`) and served statically by the Go backend — hence no dev server; use the watch build plus a running backend.

## Shared code

`shared/` holds framework-free TypeScript used by both `embed` and `frontend`, such as the proof-of-work CAPTCHA solver (`shared/pow.ts`). It's not a workspace: both import it by relative path, which is why the frontend's `rootDir` is the repo root. It's linted with the embed's rules and tested by the embed's Jest specs.

## Embed widget architecture

`embed/src` is the embeddable `comentario.js` widget: plain TypeScript custom elements (no framework), built by gulp+webpack, tested with jest. `comentario-comments.ts` is the main web component; dialogs, comment cards, and the editor are hand-rolled on top of `element-wrap.ts`/`ui-toolkit.ts`. It talks to the backend via `api.ts` (HTTP) and `ws-client.ts` (live updates).
