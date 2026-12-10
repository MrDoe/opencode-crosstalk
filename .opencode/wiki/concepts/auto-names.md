---
title: Auto-assigned session names
tags: [concept, names, directory, tui]
sourceRefs: [src/core/names.ts, src/core/mesh.ts, src/index.ts, src/tui/index.tsx]
lastReviewed: 2026-12-10
---

# Auto-assigned session names

Every session in the directory carries a unique human name — or it used to
all show up as "crosstalk".

## The bug

The TUI rendered `session()?.name ?? "crosstalk"` under every avatar, and
nothing ever assigned a name unless the model itself called
`crosstalk_status { name }`. Auto-declared placeholder records (title →
goal/summary) and nameless declarations therefore all displayed the plugin's
own name, making every session look like the same one.

## The fix: a curated pool, drawn deterministically

`src/core/names.ts` holds `NAME_POOL` — 89 plain human first names, all
within `NAME_MAX_LENGTH = 6` characters, letters only (so every entry
satisfies the `crosstalk_status` name pattern without quoting). The pool is
deliberately free of tool, product, or role words: a session called "Wiki" or
"Bot" reads as the plugin talking, not as a peer to address.
`test/names.test.ts` holds the line on size, shape, and uniqueness of the
pool itself.

`pickAutoName(sessionID, isTaken)` hashes the session id (FNV-1a, the same
hash as avatars) into the pool and probes forward — open addressing — until
it finds a name the caller reports as free. Consequences:

- **Stable**: the same session always draws the same name.
- **Collision-free by construction**: the probe skips names visible peers
  already hold, so auto-assignment never trips the `nameConflict` refusal.
- **Graceful**: an exhausted pool returns `undefined` and the record stays
  nameless (the TUI fallback remains as a last resort).

## Where names get assigned

Three places in `Mesh`, one rule — *a record that shows up in the directory
gets a name*:

1. `declare()` — a real declaration without a name draws one after the merge.
   A name is **frozen once assigned**: a later `crosstalk_status { name }`
   carrying a different name is refused (the rest of the declaration still
   lands), so a session keeps exactly one name for life.
2. `autoDeclareFromTitle()` — the title placeholder is a directory entry a
   peer may read and address, so it names itself the same way; renames keep
   the name it already has.
3. `assignNames()` — a startup backfill (next to `assignPortraits()` in
   `src/index.ts`) for records restored from snapshots written before
   auto-naming existed: task-bearing (or portrait-bearing) records without a
   name get one; held names are never replaced; sessions that never declared
   stay as they are.

Names persist through the snapshot like any declared field — no
`SNAPSHOT_VERSION` bump, because old snapshots simply lack names and the
backfill fills them.

## One name, frozen

A name is assigned once and never replaced. `Mesh.declare` drops a differing
`name` on an already-named record — the rest of the declaration still lands —
and reports it as `nameFrozen`, which `crosstalk_status` turns into a hint:
*"your name is frozen to X"*. Freezing is what keeps a session's rendered
identity singular. The TUI writes the name into the tab title as `Name: base`
and only strips a prefix matching the *current* name, so before the freeze a
rename stacked the old name into the title (`Sylvia: George: My task`). With
the name frozen, that accumulation is unreachable. The escape hatch is
`autoDeclare: false` — no placeholder name is drawn, so the first declaration
carries the session's one name.

## Side effects worth knowing

- The portrait seed: `chooseAvatar` hashes `name ?? sessionID`, and the auto
  name is assigned before the portrait freezes, so both freeze paths seed
  with the name. Art is still frozen forever once assigned.
- Tab titles: the TUI's `titleWithEmoticon` now decorates every session's
  title (`Name: base`), not just named ones — the auto name is a declared
  name as far as the decoration is concerned.
- Peer lines and status headers show the name between id and status
  (`- ses_b  (Tabea)  running`); tests that matched the old nameless shape
  were updated with it.

## See also

- [[entities/mesh]] — `declare`, `assignNames`, the name-conflict rule.
- [[concepts/omo-slim-extension-landing]] — the avatar and title decoration
  the names feed into.