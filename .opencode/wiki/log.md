# Wiki log

## [2026-12-14] release | 0.5.2 — the session-name freeze
Cut `0.5.2` (`212c780`, tag `v0.5.2`) for the name freeze (`98862df`): a name
is assigned once and never replaced, so a session keeps exactly one name and
the TUI tab title can no longer stack an old one. Run 49282759938 green —
check, tag-vs-package.json verification, and the OIDC stage of 0.5.2. Approval
pending in the npm web UI. Caveat: `latest` is still 0.4.0 (the Dec 7
out-of-order artifact) and the 0.5.1 stage was never approved, so approve 0.5.2
last — or alone — and `latest` lands on it.

## [2026-12-10] change | a session's name is frozen once assigned
`Mesh.declare` used to let a later `crosstalk_status { name }` replace the
auto-drawn name ("the model's choice wins"). That let a session's rendered
identity drift — and because the TUI writes the name into the tab title and
only strips a prefix matching the *current* name, a rename stacked the old
name into the title (`Sylvia: George: My task`). Names are now frozen: a
differing `name` on an already-named record is dropped (the rest of the
declaration still lands) and reported as `nameFrozen`, which `crosstalk_status`
surfaces as a hint. The "model's choice wins" tests flipped to freeze
assertions, and the RPC-directory test declares its name with `autoDeclare:
false` so it is the first (and only) name. Escape hatch: `autoDeclare: false`.
`npm run check` green (311 tests). Documented in [[concepts/auto-names]],
README, and AGENTS.md.

## [2026-12-07] release | 0.5.1 — `latest` restored by a fresh release
The browser approval published both stages out of order (0.5.0 at 15:12:57Z,
0.4.0 at 15:13:08Z), and the `latest` dist-tag follows publication order — so
it stuck on 0.4.0, the build without auto-naming. The clean fix
(`npm dist-tag add opencode-crosstalk@0.5.0 latest`) needs an authenticated
CLI, but the account's only 2FA method is a security key (fingerprint,
browser-only): no OTP is producible and the PC has no browser for the login
flow. Resolution: cut `0.5.1` (`a81b8d5`, tag `v0.5.1`) — the only pending
stage, so its single approval publishes it last and `latest` lands on it.
Run 47853840085 green; approval pending in the npm web UI.

## [2026-12-07] release | v0.5.0 staged — auto-assigned session names
Pushed the auto-naming work (`2b097dd`), cut `v0.5.0` with
`npm version minor` (`9c70bd8`), pushed `main` + tag. Run 47849529954 went
green: check, tag-vs-package.json verification, and the OIDC stage of 0.5.0.
Approval is pending in the npm web UI (browser 2FA — staged versions cannot
be approved with an OIDC token); the 0.4.0 stage from 2026-11-26 is still
awaiting approval too, so the live version remains 0.3.0 until one lands.

## [2026-12-07] change | every session auto-names itself — no more "crosstalk"
Every session without a declared name rendered under the plugin's own name
(TUI fallback `?? "crosstalk"`), so the directory showed the same face for
everyone. Added `src/core/names.ts`: a curated pool of 89 plain human first
names (≤ 6 characters, no tool/product words like "Wiki") and
`pickAutoName`, a deterministic FNV-1a open-addressed draw that skips names
visible peers hold. `Mesh.declare`, `Mesh.autoDeclareFromTitle`, and a new
startup backfill `Mesh.assignNames()` (next to `assignPortraits()` in
`src/index.ts`) now assign names wherever a record becomes visible; the
model's own `crosstalk_status { name }` always replaces the auto one. Tests:
`test/names.test.ts` plus three new mesh tests; two existing tool-text
assertions updated because peer lines now carry the name
(`- ses_b  (Tabea)  running`). `npm run check` green (310 tests). Documented
in [[concepts/auto-names]], README, and AGENTS.md.

## [2026-11-26] release | v0.4.0 staged after conflict-marker fix
Merge `7dffd80` had committed unresolved conflict markers in `src/config.ts`
(autoDeclare vs loopGuard — both kept; both features are live in
`src/index.ts` and `src/tools/index.ts`), and the same merge lost the
`normalizeResource` import in `src/tui/index.tsx`. Fixed in `f360982` +
`e0c27dc`, `npm run check` green (304 tests), cut `v0.4.0` with
`npm version minor`; run 45793715041 staged `0.4.0`
(id 70a3e9d1-79bd-4752-8b46-8e52290f5c37, tag latest). Approval in the npm
web UI pending. The global install is the `opencode.jsonc` path entry to the
checkout, so it runs 0.4.0 code already.

## [2026-11-24] ingest | OMO-Slim extension landing — nine tools, briefs, roles

## [2026-10-29] seed | runtime, install, and coordination wall
Read `src/index.ts`, `src/core/mesh.ts`, `src/config.ts`, `scripts/setup.mjs`, the
README, and the test harness. Seeded the entity pages for the plugin entrypoint
and the mesh, plus the briefing, global-install, and communication-wall concepts.

## [2026-10-29] ingest | always-on session briefing
The `context` hook used to return early at zero peers and zero leases, so the
first session in a project never learned the channel existed and never declared
a name or role. It now always pushes a briefing: a compact declaration nudge
while alone, the full coordination text once a peer or lease exists. Tests
updated (`test/setup.test.ts`), README and AGENTS.md brought in line.

## [2026-10-29] release | v0.2.0
Bumped `package.json`/`package-lock.json` to 0.2.0, committed the always-on
briefing, tagged `v0.2.0`, pushed `main` + tag, and created the GitHub release.
npm publish is pending credentials (`npm whoami` → ENEEDAUTH); the tarball
dry-run is clean.

## [2026-10-29] release | npm 0.2.0 live and staged publishing workflow
`opencode-crosstalk@0.2.0` is live on npm and `latest` points at it; the
`0.0.0-stage` stub was the registry's first-publish placeholder and stays in the
version list. Added `.github/workflows/publish.yml`: `v*` tags run the check,
verify the tag against `package.json`, and stage with
`npm stage publish --provenance`; approval happens in the npm web UI with
browser 2FA. The workflow upgrades npm to 12 first (Node 22 ships npm 10, which
has no `stage`). `NPM_TOKEN` repository secret still has to be created.

## [2026-10-29] release | trusted publishing replaces the 7-day token
Deleted the `NPM_TOKEN` secret. `.github/workflows/publish.yml` now authenticates
with GitHub OIDC (`id-token: write`) and runs `npm stage publish --access public`
with no token at all. One-time setup on npmjs.com: package Settings → Trusted
publishing → GitHub Actions, `MrDoe` / `opencode-crosstalk` / `publish.yml`;
the config must complete its first publish within 2 days. `npm stage list` and
`npm stage approve` cannot use OIDC, so approval stays in the browser.

## [2026-11-05] change | inferred tool modes replace the host's Missing key error
The host validates tool input against the JSON Schema before `execute`, so a
missing `required` key produced the bare `Invalid arguments for tool … Missing
key` block with no accepted values. Made `crosstalk_claim.action` optional and
inferred (`resources` → claim, otherwise list), and made `crosstalk_wait.for`
optional and inferred from exactly one of `sessionID`/`resource`; both refusals
that remain now read as prose. `readEnum` errors append the received value.
Tests, README, AGENTS.md updated. Documented the rule and the two-phase
validation in [[concepts/tool-argument-errors]].
