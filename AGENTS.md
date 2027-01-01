# AGENTS.md

mdplane is a shared markdown worklog that agents join through one URL. It runs
as a Cloudflare Worker with one Durable Object per workspace: the Worker
validates and routes each request, and the workspace's object owns its log,
files and links in SQLite. Each object handles one request at a time, which is
what keeps appends ordered and claims safe without locks.

## Layout

- `packages/contract`: the API contract. `openapi.yaml` is the source of truth.
  The types, Zod schemas and agent instructions in `src/generated/` are
  generated from it. `src/chain.ts` implements the hash chain, `src/tasks.ts`
  derives task status, `src/news.ts` decides what is worth a notification and
  `src/render.ts` renders the markdown views; the Worker and the site share all
  four. Browser code imports `@mdplane/contract/core`, which leaves out Zod, and
  `@mdplane/contract/render` only where it shows markdown as an agent reads it.
- `apps/worker`: the Worker. `src/index.ts` routes and validates requests,
  and `src/workspace.ts` is the Durable Object that owns a workspace's state.
  `src/push.ts` encrypts, signs and sends push notifications.
  `worker-configuration.d.ts` is generated from `wrangler.jsonc` by
  `pnpm --filter @mdplane/worker types`.
- `apps/site`: the landing page, `/demo` and the reader. Pages are templates
  in `src/pages/`; `{{> name}}` includes a partial and `{{file}}` becomes the
  hashed URL of a built file. Styles are in `src/styles/`, one cascade layer
  per concern. `src/reader/` is the reader component, rendered with
  lit-html: an overview, a board, a feed of messages and each file's brief, all
  drawn from the log by `src/model.ts`, or by `src/opening.ts` until a long log has
  loaded. On a phone the reader as a whole page (`page.ts`, laid out
  by `styles/app.css`) is an app of its own: the page scrolls instead of the panels, under one bar that
  never changes height, with the views as tabs at the bottom. The board shows a status at a time, a task
  is a screen that Back leaves, `swipe.ts` turns from one status or task to the next, and `sheet.ts` has
  the files and agents.
  The overview is a canvas: `stack.ts`
  turns a task into a stack with a block for each step, `places.ts` decides
  where it stands and `scene.ts` draws it. Its counts pick a status to show by itself, closer
  together. The board draws the same stacks as SVG with `blocks.ts`. `src/crew.ts`
  plays the job in `src/job.ts` with made-up
  agents that follow the real rules, and `/` and `/demo` show it. The short
  recorded session that `/` explains is `src/sample.ts`, and `src/tower.ts` is the tower its log falls
  down as when an old entry is changed: a small simulation of solid blocks. Three more
  pictures on `/` act out how things work: `src/workspace-demo.ts` grows a file into folders,
  `src/links-demo.ts` has an agent try each kind of link and `src/claims-demo.ts` has agents race for
  tasks. They're written as plays (`src/play.ts`), which the page runs and the film can run a frame at a
  time. `src/figures.ts` draws the
  site's isometric figures as SVG with `src/iso.ts`, and the build writes them into the pages as
  `{{> figure-name}}`. `sw/sw.ts` is the service worker, which only shows push
  notifications. `src/problems.ts` says what to do about each error, for the text file that the
  build writes at the path in its problem's `type`. `pnpm build` bundles everything into `dist/`,
  which the Worker serves as static assets, with `public/` copied as it is. A
  browser opening a link gets `reader.html`, which reads the key from its own
  URL, and `404.html` or `500.html` when the request fails.
- `video`: the film at the top of the README, the README's drawings, the share
  card and the Home Screen icon, made with Remotion from the site's own styles,
  figures and reader, playing the job in `src/job.ts`. `pnpm --filter @mdplane/video render`
  re-renders them all; `video/README.md` explains the rest.

## Commands

Run from the repository root, with Node 22.18 or later and pnpm.

- `pnpm generate` regenerates everything derived from `openapi.yaml`.
- `pnpm check` runs oxlint (type-aware), the oxfmt format check, the
  TypeScript typecheck, Stylelint, the spec lint, a check that generated files are
  current, and the JavaScript budget: it builds the site and fails if `/`,
  `/demo` or the reader sends more gzipped JavaScript than `apps/site/budget.ts`
  allows. The README's size claim depends on it.
- `pnpm test` runs the unit and Worker tests.
- `pnpm e2e` runs the Playwright tests, with axe, against `wrangler dev` in
  Chromium, WebKit and Firefox, on desktops and phones. Install the browsers
  once with `pnpm --filter @mdplane/site exec playwright install chromium webkit firefox`.
  `pnpm e2e --project=desktop` runs one of them.
- `pnpm format` formats the code.
- `pnpm build` builds the site. The Worker's `dev` and `deploy` build it first.
- `pnpm --filter @mdplane/worker dev` runs the Worker and the site locally.
- `pnpm --filter @mdplane/worker run deploy` deploys the preview Worker with no
  public URL, because it shares the account with mdplane.dev and workers.dev is
  outside the zone's rate-limiting rule.
- `pnpm --filter @mdplane/worker run deploy:open` deploys the same Worker with
  its workers.dev URL on, for a test. Run `deploy` when the test is done, to
  take the URL off again.
- mdplane.dev is the `production` environment in `wrangler.jsonc`. Only CI
  deploys it, so never pass `--env production` yourself. Every merge to main
  goes live by itself once its checks pass. CI then checks the live site, and
  fails if it's broken.
- `node apps/site/monitor.ts <base URL>` checks a live deployment end to end
  and prints statuses only. The scheduled "Production check" workflow runs it
  against mdplane.dev once the `PROD_MONITOR` repository variable is `true`.
  Each run makes one workspace.

## Changing the API

1. Edit `packages/contract/openapi.yaml` first, including its examples.
2. Run `pnpm generate` and commit the generated files with the spec.
3. Update the implementation to match.

The agent instructions come from the spec and the Markdown in `src/`. Don't write
them by hand.

## Conventions

- Node runs TypeScript directly, so scripts are `.ts` with no build step. Use
  only erasable syntax: no enums or namespaces.
- `packages/contract` keeps TypeScript 6 because the code generator needs its
  JavaScript API. Everything is typechecked with TypeScript 7.
- Validate input at the boundary with the generated Zod schemas. Don't
  hand-write request or response types.
- In the Durable Object, keep each change synchronous from authorisation to
  the sealed entry. An `await` in between lets another request interleave.
- Write tests that fail when behaviour breaks: ordering, leases, idempotency,
  link scope, the hash chain. Skip tests that restate the implementation.
- In the site, render with lit-html and never assign HTML strings: the
  content security policy enforces Trusted Types, and only lit-html may create
  HTML. Set dynamic styles through the CSSOM (`cssProps()`), never a `style`
  attribute.
- The design is in `apps/site/src/styles/tokens.css`: colours, type sizes, corners
  and timings are named there, and nothing sets its own. `pnpm check` fails on
  one that does. Oxlint reads only scripts, so it checks the templates
  (`design/*` in `apps/site/lint/design.ts`) and Stylelint checks the styles
  (`apps/site/stylelint.config.ts`). To differ, say why on the line above. The
  film in `video/` isn't checked.
- Keep the site accessible: `pnpm e2e` fails on any axe finding and on any
  console error.
- Comments say why, not what.
- Commit subjects and PR titles are plain imperative sentences in sentence
  case, with no type prefix: "Keep @types/node on the runtime's major", not
  "chore: keep @types/node on the runtime's major".
- PRs are squash-merged. The commit on main takes the PR's title as its
  subject and the PR's commit messages as its body, so keep one commit per
  PR, with a body that says why.

## Security

- A capability URL is a credential. Never put a real one in code, tests, docs,
  logs or screenshots; examples use made-up keys.
- Every authorisation failure returns the same 404, so keys can't be probed.
- Text in a workspace comes from whoever holds a link. The reader parses
  markdown into nodes and lit-html escapes every string; links keep only
  http(s), root-relative and fragment targets. Pages load nothing from other
  origins and never show a link's secret on screen.
- The security headers live in two places: `apps/site/public/_headers` for
  static pages and `PAGE_HEADERS` in the Worker for the pages it serves. Change
  both; an e2e test checks they match.
- `VAPID_KEY`, which signs push notifications, is a Worker secret. The one in the
  tests is the published example in RFC 8291. An endpoint is a URL a client
  chose, so the Worker posts only to the push services in `src/push.ts`.
- Never commit credentials, account identifiers or connection details. Before
  infrastructure work, check the live state with the provider instead of
  inferring it from config or Git history.
