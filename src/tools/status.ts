/**
 * @fileoverview `crosstalk_status` — declare who you are, see who else is here.
 */

import { SNAPSHOT_VERSION } from "../core/mesh.ts"
import { meshStorageKey } from "../storage.ts"
import { formatStatus, SUMMARY_STALE_MS, relativeAge } from "../core/format.ts"
import { ArgError, readString, readStringArray } from "./args.ts"
import { jsonSchema, run, type ToolDeps, type CrosstalkToolInfo } from "./types.ts"

/**
 * Health of the instance guard `src/index.ts` keeps on `globalThis` (same
 * process, shared by every plugin load): the locations live instances own and
 * the loads it refused. Both are the twin-install trace a log-less model
 * cannot otherwise see; the read is strict — anything but the exact promised
 * shape yields `undefined`, so a refactor there costs a line, not a lie.
 */
function guardHealth(): { locations: number; refused: number } | undefined {
  const guard = (globalThis as { __crosstalk?: { owners?: unknown; refused?: unknown } }).__crosstalk
  if (!(guard?.owners instanceof Map) || typeof guard.refused !== "number") return undefined
  return { locations: guard.owners.size, refused: guard.refused }
}

/** A human name is a nickname: letters, digits, spaces, `-`, `_`; 1-32 chars. */
const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9 _-]{0,31}$/

export function statusTool(deps: ToolDeps): CrosstalkToolInfo {
  return {
    name: "status",
    description: [
      "Declare what this session is working on and see every other session on this channel.",
      "Call this early in a task: peers use your role to route messages, and it is how two agents",
      "on one repository discover each other. Give yourself a unique human name so the user and",
      "peers can address you (\"tell George…\"). Fields you leave out keep their previous value.",
      "Set `summary` — one or two short sentences on what you are doing right now — and refresh it",
      "whenever your task changes: it is shown under your avatar in the sidebar and read by peers.",
      "Returns your own record plus the peer list with each peer's status, activity age, unread mail,",
      "and any files they have already leased.",
      "The output carries a self-check line (snapshot format, storage key, live plugin locations)",
      "so an install problem is visible without reading server logs.",
    ].join(" "),
    input: jsonSchema({
      type: "object",
      properties: {
        name: {
          type: "string",
          description: 'Unique human name others can address you by, e.g. "George" (letters, digits, spaces, - and _)',
        },
        role: { type: "string", description: "Short noun for your job, e.g. reviewer, migrator, tester" },
        goal: { type: "string", description: "What you are trying to accomplish in this session" },
        summary: {
          type: "string",
          description:
            "What you are doing right now: 1-2 short sentences, shown under your avatar and read by peers. Refresh it when your task changes",
        },
        workingOn: {
          type: "array",
          items: { type: "string" },
          description: "Files or areas you expect to touch, e.g. src/auth/session.ts",
        },
        note: { type: "string", description: "Anything peers should know (a blocker, a hand-off)" },
        avatar: {
          type: "string",
          description:
            'Optional avatar hint for the TUI, e.g. an emoji like "👩" or "👨" that picks the character pool',
        },
      },
      additionalProperties: false,
    }),
    async execute(input, context) {
      return run(() => {
        const selfID = context.sessionID
        const name = readString(input, "name", { max: 32 })
        if (name !== undefined && !NAME_PATTERN.test(name)) {
          throw new ArgError('"name" must start with a letter and contain only letters, digits, spaces, "-" or "_"')
        }
        const role = readString(input, "role", { max: 64 })
        const goal = readString(input, "goal", { max: 400 })
        // One or two short sentences: the live status line under the avatar.
        const summary = readString(input, "summary", { max: 200 })
        const note = readString(input, "note", { max: 400 })
        const avatar = readString(input, "avatar", { max: 32 })
        const workingOn = readStringArray(input, "workingOn", { max: 32, maxLength: 200 })

        const declared =
          name || role || goal || note || avatar || workingOn || summary
            ? deps.mesh.declare(selfID, { name, role, goal, summary, note, avatar, workingOn })
            : { view: deps.mesh.view(selfID) }
        if (declared.nameConflict) {
          return (
            `crosstalk: the name "${declared.nameConflict.name}" is already used by ${declared.nameConflict.holder}` +
            ` — pick another, or address them with crosstalk_send { to: "${declared.nameConflict.holder}" }`
          )
        }
        const self = declared.view

        const peers = deps.mesh.peers(selfID)
        const claimsHeld = self.claims.length
        const now = deps.mesh.now()
        // Diagnostics for the calling location, read once so both the hint and
        // the self-check line agree about a refused twin install.
        const health = guardHealth()
        const hints: string[] = []
        if (declared.nameFrozen) {
          hints.push(
            `your name is frozen to "${declared.nameFrozen.held}" — each session keeps exactly one name; the rest of your declaration was applied`,
          )
        }
        // A call without fields declares nothing - it only reads. Say so while
        // the record still has no task-bearing declaration of its own: an
        // agent that ran this tool bare otherwise believes it joined.
        const bareCall = !(name || role || goal || note || avatar || workingOn || summary)
        if (bareCall && (self.declared === undefined || self.declared.auto === true)) {
          hints.push(
            "this call passed no fields, so it declared nothing - crosstalk_status { name, role, goal, summary } is what joins the directory",
          )
        }
        if (peers.some((peer) => peer.claims.length > 0)) {
          hints.push("some peers hold leases — use crosstalk_claim before editing their files")
        }
        if (peers.some((peer) => !peer.addressable)) {
          hints.push("some peers are outside the communication wall and cannot be messaged")
        }
        if (self.unread > 0) hints.push(`you have ${self.unread} unread message(s) — crosstalk_inbox`)
        if (claimsHeld === 0 && peers.length > 0) {
          hints.push("claim what you are about to edit: crosstalk_claim { resources: [...] }")
        }
        // An auto-filled record carries the *title* as summary — that is not
        // the session speaking; keep nudging until a real declaration lands.
        if (self.declared?.auto === true) {
          hints.push("your directory entry is only the session title — declare for real: crosstalk_status { name, role, goal, summary }")
        } else if (self.declared?.summary === undefined && peers.length > 0) {
          hints.push('tell peers what you are doing right now: crosstalk_status { summary: "…" }')
        }
        // A summary nobody refreshes reads as a promise: the sidebar dims it
        // after the same window, so the agent hears about it at the same moment
        // the user starts seeing it.
        if (self.declared?.summaryAt !== undefined && now - self.declared.summaryAt > SUMMARY_STALE_MS) {
          hints.push(
            `your summary is ${relativeAge(self.declared.summaryAt, now)} old — refresh it: crosstalk_status { summary: … }`,
          )
        }
        const pending = deps.mesh.pendingInjectionCount(selfID)
        if (pending > 0) hints.push(`${pending} message injection(s) still pending — they retry on your next crosstalk call`)
        if (health?.refused !== undefined && health.refused > 0) {
          hints.push("a duplicate plugin load was refused (twin install) — check ~/.opencode/plugins")
        }

        // The storage key comes from the store's own formula, so the line can
        // never name a key state does not live under.
        const selfCheck = {
          snapshot: `v${SNAPSHOT_VERSION}`,
          scope: deps.options.scope,
          permission: deps.options.permission,
          codemode: deps.options.codemode,
          pending,
          persist: deps.options.persist,
          ...(deps.options.persist ? { storageKey: meshStorageKey(deps.options.storageKey, self.projectID) } : {}),
          ...(health ? { locations: health.locations, refused: health.refused } : {}),
        }

        return formatStatus({ self, peers, scope: deps.options.scope, now, hints, selfCheck })
      })
    },
  }
}
