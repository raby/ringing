// Session timeout settings, in one place: the server's idle limit (the session cookie's rolling
// expiry) and how long before it the browser warns. Answers are kept for 20 minutes of inactivity,
// with a warning 2 minutes before they are deleted: HMRC's service timeout pattern asks for at
// least 2 minutes' warning (GOV.UK's own Design System has only a backlog item for this).
// WCAG 2.2.1 (Timing Adjustable) asks for a warning and at least 20 seconds to extend; the warning
// dialog gives 2 minutes, and extending is one button.

export interface TimeoutSettings {
  /** How long a session lives without a request before its answers are deleted, in seconds. */
  readonly idleSeconds: number
  /** How long before that the warning dialog opens, in seconds. */
  readonly warningSeconds: number
}

export const DEFAULT_TIMEOUT: TimeoutSettings = { idleSeconds: 20 * 60, warningSeconds: 2 * 60 }

/** Read SESSION_IDLE_SECONDS and SESSION_WARNING_SECONDS, falling back to the defaults. */
export function timeoutFromEnv(env: NodeJS.ProcessEnv): TimeoutSettings {
  const read = (name: string, fallback: number): number => {
    const n = Number(env[name])
    return Number.isInteger(n) && n > 0 ? n : fallback
  }
  const idleSeconds = read('SESSION_IDLE_SECONDS', DEFAULT_TIMEOUT.idleSeconds)
  const warningSeconds = read('SESSION_WARNING_SECONDS', DEFAULT_TIMEOUT.warningSeconds)
  return validTimeout({ idleSeconds, warningSeconds })
}

export function validTimeout(t: TimeoutSettings): TimeoutSettings {
  if (!(t.warningSeconds > 0 && t.warningSeconds < t.idleSeconds)) {
    throw new Error(`session warning (${t.warningSeconds}s) must be positive and shorter than the idle limit (${t.idleSeconds}s)`)
  }
  return t
}

/** "20 minutes", "1 minute", "45 seconds": the idle limit as the pages state it. */
export function describeDuration(seconds: number): string {
  if (seconds % 60 === 0) {
    const m = seconds / 60
    return `${m} minute${m === 1 ? '' : 's'}`
  }
  return `${seconds} second${seconds === 1 ? '' : 's'}`
}
