// Save and come back later. A saved application is held against a random token (the return link) and
// a security question the user picks, after MoJ Forms' "save for later": a link alone would let anyone
// with the link (or the inbox it was sent to) open the answers, so returning also needs the answer to the
// question. MoJ Forms emails the link; this demonstration cannot send email, so it shows the link on
// screen and says so.
//
// What is stored: the draft, the question's id, and a salted scrypt hash of the normalised answer (never
// the answer itself). Records are keyed by a SHA-256 of the token, so a dump of the store does not reveal
// working links. Wrong answers are counted and a link stops working after `maxAttempts`; a correct
// answer consumes the link (the user can save again, which issues a new one). In memory, like the
// sessions: a real deployment would use its database and send the link by email.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { ApplicationDraft } from './journey.js'

export interface SecurityQuestion {
  readonly id: string
  readonly text: string
}

/** Three to choose from, so at least one suits each person (MoJ Forms' finding). */
export const SECURITY_QUESTIONS: readonly SecurityQuestion[] = [
  { id: 'teacher', text: 'What was the surname of your favourite teacher at school?' },
  { id: 'first-pet', text: 'What was the name of your first pet?' },
  { id: 'first-street', text: 'What was the name of the first street you lived on?' },
]

export function questionText(id: string): string | undefined {
  return SECURITY_QUESTIONS.find((q) => q.id === id)?.text
}

interface Record {
  readonly draft: ApplicationDraft
  readonly questionId: string
  readonly salt: Buffer
  readonly hash: Buffer
  readonly expiresAt: number
  attempts: number
}

export type ResumeResult =
  | { readonly ok: true; readonly draft: ApplicationDraft }
  | { readonly ok: false; readonly reason: 'wrong-answer'; readonly attemptsLeft: number }
  | { readonly ok: false; readonly reason: 'gone' } // unknown, expired, used, or locked after too many tries

export interface SavedOptions {
  /** How long a saved application can be returned to (default 28 days). */
  readonly ttlMs?: number
  /** Wrong answers allowed before the link stops working (default 5). */
  readonly maxAttempts?: number
  /** The clock, for tests. */
  readonly now?: () => number
}

/** Answers compare case-, space- and padding-insensitively: "St Mary's", " st  mary's " are the same. */
export function normaliseAnswer(answer: string): string {
  return answer.trim().replace(/\s+/g, ' ').toLowerCase()
}

export class SavedApplications {
  private readonly records = new Map<string, Record>()
  private readonly ttlMs: number
  private readonly maxAttempts: number
  private readonly now: () => number

  constructor(options: SavedOptions = {}) {
    this.ttlMs = options.ttlMs ?? 28 * 24 * 60 * 60 * 1000
    this.maxAttempts = options.maxAttempts ?? 5
    this.now = options.now ?? Date.now
  }

  /** Save a draft; returns the token for the return link and when it expires. */
  save(draft: ApplicationDraft, questionId: string, answer: string): { token: string; expiresAt: number } {
    const token = randomBytes(18).toString('base64url') // 144 random bits, 24 URL-safe characters
    const salt = randomBytes(16)
    const expiresAt = this.now() + this.ttlMs
    this.records.set(keyOf(token), {
      draft: structuredClone(draft),
      questionId,
      salt,
      hash: hashAnswer(answer, salt),
      expiresAt,
      attempts: 0,
    })
    return { token, expiresAt }
  }

  /** The question to ask for a live link, or undefined when the link does not work. */
  questionFor(token: string): string | undefined {
    return this.live(token)?.questionId
  }

  /** Check the answer: on success the draft comes back and the link is used up. */
  resume(token: string, answer: string): ResumeResult {
    const key = keyOf(token)
    const record = this.live(token)
    if (!record) return { ok: false, reason: 'gone' }
    if (timingSafeEqual(hashAnswer(answer, record.salt), record.hash)) {
      this.records.delete(key)
      return { ok: true, draft: record.draft }
    }
    record.attempts += 1
    const attemptsLeft = this.maxAttempts - record.attempts
    if (attemptsLeft <= 0) {
      this.records.delete(key)
      return { ok: false, reason: 'gone' }
    }
    return { ok: false, reason: 'wrong-answer', attemptsLeft }
  }

  /** Saved applications held (expired ones are dropped as they are found). */
  get size(): number {
    return this.records.size
  }

  private live(token: string): Record | undefined {
    const key = keyOf(token)
    const record = this.records.get(key)
    if (record && this.now() >= record.expiresAt) {
      this.records.delete(key)
      return undefined
    }
    return record
  }
}

function keyOf(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

function hashAnswer(answer: string, salt: Buffer): Buffer {
  return scryptSync(normaliseAnswer(answer), salt, 32)
}
