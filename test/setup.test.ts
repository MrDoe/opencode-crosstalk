import assert from "node:assert/strict"
import { test } from "node:test"
import plugin, { id as pluginId } from "../src/index.ts"
import { SNAPSHOT_VERSION } from "../src/core/mesh.ts"
import { createEventStream, createFakeEditor, createFakeStorage } from "./helpers/fakes.ts"
import type { CrosstalkEvent } from "../src/core/registry.ts"
import type { StorageLike } from "../src/storage.ts"

interface FakeContext {
  ctx: Record<string, unknown>
  editor: ReturnType<typeof createFakeEditor>
  events: ReturnType<typeof createEventStream>
  storage: ReturnType<typeof createFakeStorage>
  synthetic: Array<{ sessionID: string; text: string; delivery?: string; description?: string; metadata?: unknown }>
  sessionGets: string[]
  hooks: Array<{ kind: string; handler: (event: Record<string, unknown>) => void }>
  rpc: {
    registered: Array<{
      definition: { id: string }
      handlers: Record<string, (input?: unknown, context?: unknown) => unknown>
    }>
    emitted: Array<{ name: string; data: unknown }>
  }
  disposed: { tools: number; hooks: number; rpc: number }
}

function fakeContext(options: unknown = undefined, storageOverrides?: Record<string, unknown>): FakeContext {
  const editor = createFakeEditor()
  const events = createEventStream()
  const storage = createFakeStorage(storageOverrides)
  const synthetic: FakeContext["synthetic"] = []
  const sessionGets: string[] = []
  const hooks: FakeContext["hooks"] = []
  const rpc: FakeContext["rpc"] = { registered: [], emitted: [] }
  const disposed = { tools: 0, hooks: 0, rpc: 0 }

  const ctx = {
    app: { name: "opencode", version: "2.0.16", channel: "dev" },
    location: {
      directory: "/repo",
      project: { id: "proj-1", directory: "/repo", canonical: "/repo" },
    },
    options,
    tool: {
      async transform(callback: (e: unknown) => void) {
        callback(editor.editor)
        return {
          async dispose() {
            disposed.tools += 1
            editor.added.length = 0
          },
        }
      },
    },
    session: {
      async synthetic(input: FakeContext["synthetic"][number]) {
        synthetic.push(input)
        return { id: "inbox-1" }
      },
      async hook(kind: string, handler: (event: Record<string, unknown>) => void) {
        hooks.push({ kind, handler })
        return {
          async dispose() {
            disposed.hooks += 1
          },
        }
      },
      async get(input: { sessionID: string }) {
        sessionGets.push(input.sessionID)
        return {
          projectID: "proj-1",
          location: { directory: "/repo" },
          title: `enriched ${input.sessionID}`,
          agent: "build",
          time: { created: 123 },
        }
      },
    },
    event: events,
    storage: storage as unknown as StorageLike,
    rpc: {
      async register(definition: { id: string }, handlers: Record<string, (input?: unknown, context?: unknown) => unknown>) {
        rpc.registered.push({ definition, handlers })
        return {
          events: {
            async emit(name: string, data: unknown) {
              rpc.emitted.push({ name, data })
            },
          },
          async dispose() {
            disposed.rpc += 1
          },
        }
      },
    },
  }

  return { ctx, editor, events, storage, synthetic, sessionGets, hooks, rpc, disposed }
}

/** `setup` returns `void | Cleanup`; the plugin contract is that it is a function. */
function requireCleanup(value: unknown): () => Promise<void> {
  assert.equal(typeof value, "function", "setup must return a cleanup function")
  return value as () => Promise<void>
}

async function setup(options?: unknown, storageOverrides?: Record<string, unknown>) {
  const fake = fakeContext(options, storageOverrides)
  const cleanup = requireCleanup(await plugin.setup(fake.ctx as never))
  return { ...fake, cleanup }
}

/** Drive the registered event stream and let the pump drain it. */
async function emit(fake: FakeContext, event: CrosstalkEvent): Promise<void> {
  fake.events.push(event)
  await fake.events.settle()
}

test("setup registers the namespace, nine tools, and the briefing hook", async () => {
  const fake = await setup()

  assert.equal(pluginId, "opencode.crosstalk")
  assert.equal(fake.editor.namespaces[0]?.name, "crosstalk")
  assert.deepEqual(fake.editor.ids(), [
    "crosstalk_status",
    "crosstalk_peers",
    "crosstalk_send",
    "crosstalk_reply",
    "crosstalk_continue",
    "crosstalk_inbox",
    "crosstalk_claim",
    "crosstalk_heartbeat",
    "crosstalk_wait",
  ])
  assert.equal(fake.hooks.length, 1)
  assert.equal(fake.hooks[0]?.kind, "context")
  await fake.cleanup()
})

test("setup honours option overrides", async () => {
  const fake = await setup({ namespace: "mesh", permission: "coord", codemode: true, scope: "server" })

  assert.equal(fake.editor.namespaces[0]?.name, "mesh")
  for (const { tool } of fake.editor.added) {
    assert.equal(tool.options?.namespace, "mesh")
    assert.equal(tool.options?.permission, "coord")
    assert.equal(tool.options?.codemode, true)
  }
  await fake.cleanup()
})

test("announce: false skips the briefing hook entirely", async () => {
  const fake = await setup({ announce: false })
  assert.equal(fake.hooks.length, 0)
  await fake.cleanup()
})

test("events from the stream populate the mesh the tools read", async () => {
  const fake = await setup()
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_a", projectID: "proj-1", location: { directory: "/repo" }, title: "one" },
  })
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_b", projectID: "proj-1", location: { directory: "/repo" }, title: "two" },
  })
  await emit(fake, { type: "session.execution.started", data: { sessionID: "ses_b" } })

  const peers = await fake.editor.byName("peers").execute({ includeSelf: true }, {
    sessionID: "ses_a" as never,
    signal: new AbortController().signal,
    progress: async () => {},
  } as never)
  const text = String(peers.content)
  assert.match(text, /2 found, 1 running/)
  // The auto-declared peers carry a human name now, between id and status.
  assert.match(text, /ses_b\s+(\(\w+\)\s+)?running/)
  await fake.cleanup()
})

test("a message sent by one session is injected into the other", async () => {
  const fake = await setup()
  for (const id of ["ses_a", "ses_b"]) {
    await emit(fake, {
      type: "session.created",
      data: { sessionID: id, projectID: "proj-1", location: { directory: "/repo" } },
    })
  }

  const result = await fake.editor.byName("send").execute(
    { to: "ses_b", text: "hold src/auth.ts", kind: "request" },
    { sessionID: "ses_a" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )

  assert.match(String(result.content), /✓ ses_b/)
  assert.equal(fake.synthetic.length, 1)
  const injected = fake.synthetic[0]
  assert.equal(injected?.sessionID, "ses_b")
  assert.equal(injected?.delivery, "steer")
  assert.match(injected?.text ?? "", /\[crosstalk\]/)
  assert.match(injected?.text ?? "", /hold src\/auth\.ts/)
  assert.match(injected?.text ?? "", /crosstalk_send/)
  assert.equal(
    (injected?.metadata as { crosstalk: { kind: string } }).crosstalk.kind,
    "request",
    "the injected message is tagged as crosstalk mail",
  )
  await fake.cleanup()
})

test("a message whose injection failed is delivered on the recipient's next tool call", async () => {
  const fake = fakeContext()
  let rejectNext = true
  fake.ctx.session = {
    async synthetic(input: FakeContext["synthetic"][number]) {
      if (rejectNext) {
        rejectNext = false
        throw new Error("session belongs to another location")
      }
      fake.synthetic.push(input)
      return { id: "inbox-1" }
    },
    async hook(kind: string, handler: (event: Record<string, unknown>) => void) {
      fake.hooks.push({ kind, handler })
      return {
        async dispose() {
          fake.disposed.hooks += 1
        },
      }
    },
  }
  const cleanup = requireCleanup(await plugin.setup(fake.ctx as never))

  for (const id of ["ses_a", "ses_b"]) {
    await emit(fake, {
      type: "session.created",
      data: { sessionID: id, projectID: "proj-1", location: { directory: "/repo" } },
    })
  }
  const context = (sessionID: string) =>
    ({ sessionID: sessionID as never, signal: new AbortController().signal, progress: async () => {} }) as never

  const sent = await fake.editor.byName("send").execute({ to: "ses_b", text: "over here" }, context("ses_a"))
  assert.match(String(sent.content), /queued only: session belongs to another location/)
  assert.equal(fake.synthetic.length, 0, "the first injection was rejected")

  // Any crosstalk call from the recipient retries it — no polling required.
  await fake.editor.byName("status").execute({}, context("ses_b"))
  assert.equal(fake.synthetic.length, 1)
  assert.match(String(fake.synthetic[0]?.text ?? ""), /over here/)
  await cleanup()
})

test("a claim from one session blocks the other through the tool surface", async () => {
  const fake = await setup()
  for (const id of ["ses_a", "ses_b"]) {
    await emit(fake, {
      type: "session.created",
      data: { sessionID: id, projectID: "proj-1", location: { directory: "/repo" } },
    })
  }
  const context = (sessionID: string) =>
    ({ sessionID: sessionID as never, signal: new AbortController().signal, progress: async () => {} }) as never

  const taken = await fake.editor.byName("claim").execute(
    { action: "claim", resources: ["src/auth.ts"], note: "in progress" },
    context("ses_a"),
  )
  assert.match(String(taken.content), /1 claimed/)

  const blocked = await fake.editor.byName("claim").execute({ action: "claim", resources: ["src/auth.ts"] }, context("ses_b"))
  assert.match(String(blocked.content), /refused/)
  assert.match(String(blocked.content), /held by ses_a \(in progress\)/)
  await fake.cleanup()
})

test("every session is briefed, compact while it is alone", async () => {
  const fake = await setup()
  const handler = fake.hooks[0]?.handler
  assert.ok(handler)

  const push = (sessionID: string) => {
    const pushed: Array<{ type: string; text: string }> = []
    handler({ sessionID, system: pushed })
    return pushed
  }

  const alone = push("ses_a")
  assert.equal(alone.length, 1, "a lone session still learns the channel exists")
  assert.equal(alone[0]?.type, "text")
  assert.match(alone[0]?.text ?? "", /crosstalk_status/)
  assert.match(alone[0]?.text ?? "", /No other session is on this channel right now/)

  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_b", projectID: "proj-1", location: { directory: "/repo" } },
  })
  const announced = push("ses_a")
  assert.equal(announced.length, 1)
  assert.equal(announced[0]?.type, "text")
  assert.match(announced[0]?.text ?? "", /crosstalk_claim/)
  assert.match(announced[0]?.text ?? "", /1 other session is on this channel/)
  await fake.cleanup()
})

test("a lease without a peer still gets the full briefing", async () => {
  const fake = await setup()
  const context = { sessionID: "ses_a" as never, signal: new AbortController().signal, progress: async () => {} }
  await fake.editor.byName("claim").execute({ action: "claim", resources: ["src/a.ts"] }, context as never)

  const pushed: Array<{ type: string; text: string }> = []
  fake.hooks[0]?.handler({ sessionID: "ses_a", system: pushed })
  assert.equal(pushed.length, 1)
  assert.match(pushed[0]?.text ?? "", /crosstalk_claim/)
  assert.match(pushed[0]?.text ?? "", /1 file is already leased/)
  await fake.cleanup()
})

test("a snapshot on disk is restored into a fresh mesh", async () => {
  const snapshot = {
    version: SNAPSHOT_VERSION,
    savedAt: 0,
    peers: [{ sessionID: "ses_old", status: "running" as const, lastSeen: Date.now(), title: "restored" }],
    claims: [{ key: "/repo/src/a.ts", raw: "src/a.ts", holder: "ses_old", acquired: 0, expires: Date.now() + 60_000 }],
  }
  const fake = await setup(undefined, { "crosstalk/proj-1": snapshot })

  const listed = await fake.editor.byName("peers").execute(
    { scope: "server" },
    { sessionID: "ses_new" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )
  assert.match(String(listed.content), /ses_old/)
  assert.match(String(listed.content), /restored/)
  await fake.cleanup()
})

test("a v1 snapshot on disk migrates: declarations survive, leases do not", async () => {
  const snapshot = {
    version: 1,
    savedAt: 0,
    peers: [
      {
        sessionID: "ses_old",
        status: "running" as const,
        lastSeen: Date.now(),
        title: "upgraded",
        declared: { name: "Legacy", role: "driver" },
        portrait: "male/3-pilot.png",
      },
    ],
    claims: [{ key: "/repo/src/a.ts", raw: "src/a.ts", holder: "ses_old", acquired: 0, expires: Date.now() + 60_000 }],
  }
  const fake = await setup(undefined, { "crosstalk/proj-1": snapshot })

  const listed = await fake.editor.byName("peers").execute(
    { scope: "server" },
    { sessionID: "ses_new" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )
  assert.match(String(listed.content), /Legacy/, "the declaration is carried across the upgrade")

  const claimed = await fake.editor.byName("claim").execute(
    { action: "list" },
    { sessionID: "ses_old" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )
  assert.doesNotMatch(String(claimed.content), /src\/a\.ts/, "the twin-warped lease is not resurrected")
  await fake.cleanup()
})

test("cleanup disposes the tools and the hook, and stops consuming events", async () => {
  const fake = await setup()
  assert.equal(fake.editor.added.length, 9)

  await fake.cleanup()

  assert.equal(fake.disposed.tools, 1)
  assert.equal(fake.disposed.hooks, 1)
  assert.equal(fake.disposed.rpc, 1)
  assert.equal(fake.editor.added.length, 0, "tools are removed from the catalog")
  assert.throws(() => fake.editor.byName("peers"), /was not registered/)

  // Events arriving after unload must not resurrect anything or reject.
  fake.events.push({ type: "session.created", data: { sessionID: "ses_late" } })
  await fake.events.settle()
  assert.equal(fake.storage.data.has("crosstalk/proj-1"), true, "the final snapshot is written")
})

test("the RPC directory exposes declared sessions", async () => {
  // Names are frozen once assigned, so the declared name below must be this
  // session's first — autoDeclare is off to keep the title from drawing one.
  const fake = await setup({ autoDeclare: false })
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_a", projectID: "proj-1", location: { directory: "/repo" }, title: "one" },
  })
  await fake.editor.byName("status").execute(
    { name: "Rita", role: "coder", summary: "rewriting the session store", avatar: "👩" },
    { sessionID: "ses_a" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )

  const registration = fake.rpc.registered[0]
  assert.equal(registration?.definition.id, "crosstalk")
  const payload = (await registration?.handlers.directory?.()) as {
    sessions: Array<{
      sessionID: string
      name?: string
      role?: string
      summary?: string
      summaryAt?: number
      avatar?: string
      portrait?: string
    }>
  }
  const rita = payload.sessions.find((session) => session.sessionID === "ses_a")
  assert.equal(rita?.name, "Rita")
  assert.equal(rita?.role, "coder")
  assert.equal(rita?.summary, "rewriting the session store")
  assert.equal(typeof rita?.summaryAt, "number", "the summary carries its age for the TUI's dimming")
  assert.equal(rita?.avatar, "👩")
  const frozen = rita?.portrait
  assert.ok(frozen !== undefined && /^(female|male)\//.test(frozen), "a task-bearing declaration carries a frozen portrait")

  // A later declaration with a different role must not move the artwork.
  await fake.editor.byName("status").execute(
    { role: "manager" },
    { sessionID: "ses_a" as never, signal: new AbortController().signal, progress: async () => {} } as never,
  )
  const again = (await registration?.handlers.directory?.()) as typeof payload
  assert.equal(again.sessions.find((session) => session.sessionID === "ses_a")?.portrait, frozen)
  await fake.cleanup()
})

test("a peer that missed session.created is healed through session.get", async () => {
  const fake = await setup()
  // A status event alone creates a bare record: no project, no directory.
  await emit(fake, { type: "session.status", data: { sessionID: "ses_late" } })
  await fake.events.settle()

  const registration = fake.rpc.registered[0]
  const payload = (await registration?.handlers.directory?.()) as {
    sessions: Array<{ sessionID: string; projectID?: string; directory?: string; title?: string; goal?: string; portrait?: string }>
  }
  const healed = payload.sessions.find((session) => session.sessionID === "ses_late")
  assert.equal(healed?.projectID, "proj-1")
  assert.equal(healed?.directory, "/repo")
  assert.equal(healed?.goal, "enriched ses_late", "the healed title becomes the fallback declaration")
  assert.ok(healed?.portrait !== undefined, "a fallback task freezes a portrait, so the sidebar renders the session")
  assert.equal(fake.sessionGets.length, 1, "the host is asked once per session")

  // A later event must not trigger another read.
  await emit(fake, { type: "session.status", data: { sessionID: "ses_late" } })
  await fake.events.settle()
  assert.equal(fake.sessionGets.length, 1)
  await fake.cleanup()
})

test("titles auto-declare until the session speaks for itself", async () => {
  const fake = await setup()
  const context = { sessionID: "ses_a" as never, signal: new AbortController().signal, progress: async () => {} } as never
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_a", projectID: "proj-1", location: { directory: "/repo" }, title: "Fix login" },
  })

  const registration = fake.rpc.registered[0]
  const directory = async () =>
    (await registration?.handlers.directory?.()) as {
      sessions: Array<{ sessionID: string; name?: string; goal?: string; summary?: string; role?: string; portrait?: string }>
    }

  let entry = (await directory()).sessions.find((session) => session.sessionID === "ses_a")
  assert.equal(entry?.goal, "Fix login", "the title fills the goal while nothing is declared")
  assert.equal(entry?.summary, "Fix login", "and the live summary")
  assert.ok(entry?.portrait !== undefined, "the fallback task brings a portrait")
  assert.ok(entry?.name !== undefined, "the placeholder carries a human name, not the plugin's")
  const placeholderName = entry?.name

  await emit(fake, { type: "session.renamed", data: { sessionID: "ses_a", title: "Fix login form" } })
  entry = (await directory()).sessions.find((session) => session.sessionID === "ses_a")
  assert.equal(entry?.goal, "Fix login form", "the placeholder follows a rename")
  assert.equal(entry?.name, placeholderName, "a rename keeps the name it already had")

  await fake.editor.byName("status").execute({ role: "fixer", summary: "reproducing" }, context)
  await emit(fake, { type: "session.renamed", data: { sessionID: "ses_a", title: "Renamed by hand" } })
  entry = (await directory()).sessions.find((session) => session.sessionID === "ses_a")
  assert.equal(entry?.role, "fixer")
  assert.equal(entry?.summary, "reproducing", "the model's own summary survives a rename")
  assert.equal(entry?.goal, "Fix login form", "the last placeholder stands until the model sets a goal")
  await fake.cleanup()
})

test("autoDeclare: false leaves undeclared sessions bare", async () => {
  const fake = await setup({ autoDeclare: false })
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_a", projectID: "proj-1", location: { directory: "/repo" }, title: "Fix login" },
  })

  const registration = fake.rpc.registered[0]
  const payload = (await registration?.handlers.directory?.()) as {
    sessions: Array<{ sessionID: string; goal?: string; portrait?: string }>
  }
  const entry = payload.sessions.find((session) => session.sessionID === "ses_a")
  assert.equal(entry?.goal, undefined)
  assert.equal(entry?.portrait, undefined)
  await fake.cleanup()
})

test("persist: false leaves storage untouched", async () => {
  const fake = await setup({ persist: false })
  await emit(fake, {
    type: "session.created",
    data: { sessionID: "ses_a", projectID: "proj-1", location: { directory: "/repo" } },
  })
  await fake.cleanup()
  assert.equal(fake.storage.data.size, 0)
})

test("a storage write failure does not break setup or cleanup", async () => {
  const fake = fakeContext()
  fake.storage.set = async () => {
    throw new Error("disk full")
  }
  const cleanup = requireCleanup(await plugin.setup(fake.ctx as never))
  assert.equal(fake.editor.added.length, 9)
  await assert.doesNotReject(() => cleanup())
})

test("an unusable stored snapshot is ignored instead of failing setup", async () => {
  for (const bad of [42, "nope", { version: 99, peers: [], claims: [], savedAt: 1 }]) {
    const fake = fakeContext(undefined, { "crosstalk/proj-1": bad })
    const cleanup = requireCleanup(await plugin.setup(fake.ctx as never))
    assert.equal(fake.editor.added.length, 9, `snapshot ${JSON.stringify(bad)} must be ignored, not fatal`)
    await cleanup()
  }
})

test("a second instance for the same location stays inert", async () => {
  const first = await setup()
  const warn = console.warn
  const warnings: string[] = []
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map(String).join(" "))
  }
  const holder = globalThis as { __crosstalk?: { refused?: number } }
  const refusedBefore = holder.__crosstalk?.refused ?? 0
  try {
    const second = await setup()
    assert.equal(holder.__crosstalk?.refused, refusedBefore + 1, "the guard counts the refused twin for the self-check")
    assert.equal(second.editor.added.length, 0, "the duplicate registers no tools")
    assert.equal(second.rpc.registered.length, 0, "and claims no RPC domain")
    assert.ok(warnings.some((line) => line.includes("already loaded")), "the duplicate says why it is inert")
    assert.match(warnings.join("\n"), /by file:\/\/\//, "the duplicate names the owning install")

    await second.cleanup()
    assert.equal(first.editor.added.length, 9, "the inert twin left the owner alone")
  } finally {
    console.warn = warn
  }
  await first.cleanup()

  const next = await setup()
  assert.equal(next.editor.added.length, 9, "the owner's cleanup frees the location")
  await next.cleanup()
})
