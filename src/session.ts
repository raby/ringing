// Teach express-session about the two things this service keeps per session: the in-progress draft
// and, once submitted, the completed application. Augmenting SessionData means `req.session.application`
// is typed everywhere, not an `any` hole.

import 'express-session'
import type { ApplicationDraft, SubmittedApplication } from './journey.js'

/** The session cookie's name, as the cookies page lists it. */
export const SESSION_COOKIE = 'ringing_session'

declare module 'express-session' {
  interface SessionData {
    application?: ApplicationDraft
    submission?: SubmittedApplication
    /** The return link just created by "Save and come back later", shown once on /saved. */
    savedLink?: { token: string; expiresAt: number }
  }
}
