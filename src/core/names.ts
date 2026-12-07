/**
 * @fileoverview The auto-assigned human name: a curated pool of first names,
 * and the deterministic pick that keeps every session's name unique among the
 * peers it can see.
 *
 * Host-free and pure, like the rest of `src/core`. The pool is deliberately
 * human first names only — no tool, product, or role words (a session called
 * "Wiki" or "Bot" reads as the plugin talking, not as a peer to address) —
 * and every entry fits the short-name budget, so an auto name is always a
 * compact nickname a user can type in `crosstalk_send { to: … }`.
 */

import { hash } from "./avatar.ts"

/** Longest an auto-assigned name may be; sidebar and tab titles stay compact. */
export const NAME_MAX_LENGTH = 6

/**
 * The pool auto-declared sessions draw from. Curated by hand: plain human
 * first names, letters only (so every entry satisfies the `crosstalk_status`
 * name pattern without quoting), no duplicates, every entry within
 * `NAME_MAX_LENGTH`. `test/names.test.ts` holds the line on all of it.
 */
export const NAME_POOL: readonly string[] = [
  "Ada",
  "Amit",
  "Ana",
  "Arlo",
  "Ava",
  "Axel",
  "Bess",
  "Bo",
  "Bruno",
  "Cato",
  "Cyrus",
  "Dana",
  "Della",
  "Dirk",
  "Edda",
  "Elif",
  "Enno",
  "Erik",
  "Esra",
  "Eva",
  "Finn",
  "Flora",
  "Freya",
  "Gale",
  "Greta",
  "Hans",
  "Hilde",
  "Hugo",
  "Ida",
  "Ines",
  "Ivo",
  "Jara",
  "Jari",
  "Joel",
  "Jonas",
  "Juri",
  "Kira",
  "Kurt",
  "Lara",
  "Lars",
  "Lea",
  "Lena",
  "Leo",
  "Lia",
  "Lola",
  "Luna",
  "Maja",
  "Malte",
  "Mara",
  "Marek",
  "Marta",
  "Max",
  "Mia",
  "Milo",
  "Mira",
  "Nino",
  "Noa",
  "Nora",
  "Nuno",
  "Omar",
  "Oona",
  "Otto",
  "Pia",
  "Ravi",
  "Rex",
  "Rika",
  "Rocco",
  "Rosa",
  "Rudi",
  "Rune",
  "Sana",
  "Sara",
  "Tabea",
  "Tara",
  "Thea",
  "Timo",
  "Tino",
  "Tom",
  "Ulf",
  "Uma",
  "Vera",
  "Vilma",
  "Wren",
  "Xavi",
  "Yara",
  "Yuna",
  "Zara",
  "Zeno",
  "Zita",
]

/**
 * The name for one session, or `undefined` when the pool is exhausted.
 *
 * Deterministic: the session id hashes to a start offset and the pool is
 * probed forward (open addressing) until a name is free, so the same session
 * draws the same name while its neighbourhood stays taken — and two sessions
 * that declare at the same moment still get different names. `isTaken` sees
 * the candidate exactly as it sits in the pool; the caller decides what
 * "taken" means (a visible peer, case-insensitive).
 */
export function pickAutoName(sessionID: string, isTaken: (name: string) => boolean): string | undefined {
  const start = hash(sessionID) % NAME_POOL.length
  for (let offset = 0; offset < NAME_POOL.length; offset += 1) {
    const candidate = NAME_POOL[(start + offset) % NAME_POOL.length]
    if (candidate !== undefined && !isTaken(candidate)) return candidate
  }
  return undefined
}