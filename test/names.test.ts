import assert from "node:assert/strict"
import { test } from "node:test"
import { NAME_MAX_LENGTH, NAME_POOL, pickAutoName } from "../src/core/names.ts"

test("the name pool is human, short, and free of duplicates", () => {
  assert.ok(NAME_POOL.length >= 32, "a big enough pool that exhaustion is not a real risk")
  const seen = new Set<string>()
  for (const name of NAME_POOL) {
    assert.ok(name.length <= NAME_MAX_LENGTH, `"${name}" fits the ${NAME_MAX_LENGTH}-character budget`)
    // A plain human first name — no tool, product, or role words like "Wiki"
    // or "Bot", and no spaces or digits to quote in `crosstalk_send { to: … }`.
    assert.match(name, /^[A-Z][a-z]+$/, `"${name}" is a plain human first name`)
    assert.ok(!seen.has(name.toLowerCase()), `"${name}" is listed twice`)
    seen.add(name.toLowerCase())
  }
})

test("pickAutoName is deterministic and skips taken names", () => {
  const first = pickAutoName("ses_a", () => false)
  assert.ok(first !== undefined && NAME_POOL.includes(first))
  assert.equal(pickAutoName("ses_a", () => false), first, "the same session always draws the same name")

  // Everything but one name taken: the forward probe lands on the free one.
  const onlyFree = NAME_POOL[7] as string
  assert.equal(pickAutoName("ses_b", (candidate) => candidate !== onlyFree), onlyFree)

  assert.equal(pickAutoName("ses_c", () => true), undefined, "an exhausted pool degrades to no name")
})

test("distinct sessions usually draw distinct names", () => {
  const taken = new Set<string>()
  for (let index = 0; index < 20; index += 1) {
    const name = pickAutoName(`ses_${index}`, (candidate) => taken.has(candidate.toLowerCase()))
    assert.ok(name !== undefined, "twenty sessions fit the pool with room to spare")
    taken.add(name.toLowerCase())
  }
  assert.equal(taken.size, 20, "the open-addressed probe never hands out the same name twice")
})