// The journey routes. Every question is a GET (render) plus a POST (validate → save → redirect),
// the classic POST-redirect-GET so a refresh never re-submits. Nothing here needs JavaScript: each
// form posts to the server, which is the whole progressive-enhancement claim.
//
// Two GDS details worth naming:
//   - the change round-trip — a "Change" link on check-answers carries `?return=check-answers`, and a
//     successful edit returns there instead of ploughing on through the linear flow;
//   - the resume guard — jumping straight to check-answers (or confirmation) with an unfinished
//     application bounces you back to the first unanswered question.

import type { Express, NextFunction, Request, Response } from 'express'
import {
  CHECK_ANSWERS_PATH,
  OTHER_SPECIES,
  RESERVES,
  SPECIES,
  STEPS,
  type ApplicationDraft,
  type SubmittedApplication,
  firstIncompletePath,
  formatDate,
  isComplete,
  nextPath,
  reserveLabel,
  speciesLabel,
} from './journey.js'
import { generateReference } from './reference.js'
import { SECURITY_QUESTIONS, type SavedApplications, questionText } from './saved.js'
import { SESSION_COOKIE } from './session.js'
import type { TimeoutSettings } from './timeout.js'
import {
  type FieldError,
  validateName,
  validateReserve,
  validateSpecies,
  validateStartDate,
} from './validation.js'

/** Read a string form/query value without tripping over Express's `any`-typed body. */
function readString(source: unknown, key: string): string | undefined {
  if (source && typeof source === 'object' && key in source) {
    const value = (source as Record<string, unknown>)[key]
    if (typeof value === 'string') return value
  }
  return undefined
}

/** One message per field, for the inline error on each component. */
function toErrorMap(errors: readonly FieldError[]): Record<string, string> {
  const map: Record<string, string> = {}
  for (const e of errors) if (!(e.field in map)) map[e.field] = e.message
  return map
}

function stepTitle(id: string): string {
  return STEPS.find((s) => s.id === id)?.title ?? ''
}

function draftOf(req: Request): ApplicationDraft {
  return req.session.application ?? {}
}

function returnToOf(source: unknown, key: string): '' | 'check-answers' {
  return readString(source, key) === 'check-answers' ? 'check-answers' : ''
}

/** Where "Back" goes: to check-answers mid-edit, otherwise to the previous step (or the start page). */
function backFor(stepId: string, returnTo: string): string {
  if (returnTo === 'check-answers') return CHECK_ANSWERS_PATH
  const i = STEPS.findIndex((s) => s.id === stepId)
  return i <= 0 ? '/' : (STEPS[i - 1]?.path ?? '/')
}

function destinationAfter(stepId: string, returnTo: string): string {
  return returnTo === 'check-answers' ? CHECK_ANSWERS_PATH : nextPath(stepId)
}

export interface RouteOptions {
  readonly timeout: TimeoutSettings
  readonly timeoutWarning: boolean
  readonly saved: SavedApplications
}

/** The "Save and come back later" button sends action=save alongside the page's answer. */
function wantsSave(req: Request): boolean {
  return readString(req.body, 'action') === 'save'
}

function hasAnswers(draft: ApplicationDraft): boolean {
  return Object.keys(draft).length > 0
}

/** "3 January 2027": the date a return link stops working. */
function longDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' })
}

export function registerRoutes(app: Express, options: RouteOptions): void {
  const { timeout, timeoutWarning, saved } = options

  // The timeout warning belongs only where there are answers to lose: an application in progress.
  // The layout renders the (closed) dialog and its script from this; without JavaScript the dialog
  // never opens and the session simply expires.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (timeoutWarning && req.session.application) {
      res.locals.sessionTimeout = { idleSeconds: timeout.idleSeconds, warningSeconds: timeout.warningSeconds }
    }
    next()
  })

  app.get('/', (_req, res) => {
    res.render('start', {})
  })

  // Step 1 — full name (text input).
  app.get('/applicant-name', (req, res) => {
    const returnTo = returnToOf(req.query, 'return')
    res.render('applicant-name', {
      title: stepTitle('applicant-name'),
      value: draftOf(req).applicantName ?? '',
      returnTo,
      backPath: backFor('applicant-name', returnTo),
    })
  })

  app.post('/applicant-name', (req, res) => {
    const returnTo = returnToOf(req.body, 'returnTo')
    const raw = readString(req.body, 'applicant-name')
    const { value, errors } = validateName(raw)
    if (wantsSave(req)) {
      if (!errors.length && value !== undefined) req.session.application = { ...draftOf(req), applicantName: value }
      res.redirect(303, '/save')
      return
    }
    if (errors.length || value === undefined) {
      res.status(400).render('applicant-name', {
        title: stepTitle('applicant-name'),
        value: raw ?? '',
        errors,
        errorMap: toErrorMap(errors),
        returnTo,
        backPath: backFor('applicant-name', returnTo),
      })
      return
    }
    req.session.application = { ...draftOf(req), applicantName: value }
    res.redirect(303, destinationAfter('applicant-name', returnTo))
  })

  // Step 2 — species (radios with an "other" conditional reveal).
  app.get('/species', (req, res) => {
    const returnTo = returnToOf(req.query, 'return')
    const draft = draftOf(req)
    res.render('species', {
      title: stepTitle('species'),
      species: SPECIES,
      otherId: OTHER_SPECIES,
      selected: draft.speciesId ?? '',
      otherValue: draft.otherSpecies ?? '',
      returnTo,
      backPath: backFor('species', returnTo),
    })
  })

  app.post('/species', (req, res) => {
    const returnTo = returnToOf(req.body, 'returnTo')
    const choice = readString(req.body, 'species')
    const other = readString(req.body, 'other-species')
    const { value, errors } = validateSpecies(choice, other)
    if (wantsSave(req)) {
      if (!errors.length && value !== undefined) req.session.application = withSpecies(draftOf(req), value)
      res.redirect(303, '/save')
      return
    }
    if (errors.length || value === undefined) {
      res.status(400).render('species', {
        title: stepTitle('species'),
        species: SPECIES,
        otherId: OTHER_SPECIES,
        selected: choice ?? '',
        otherValue: other ?? '',
        errors,
        errorMap: toErrorMap(errors),
        returnTo,
        backPath: backFor('species', returnTo),
      })
      return
    }
    req.session.application = withSpecies(draftOf(req), value)
    res.redirect(303, destinationAfter('species', returnTo))
  })

  // Step 3 — reserve (radios).
  app.get('/reserve', (req, res) => {
    const returnTo = returnToOf(req.query, 'return')
    res.render('reserve', {
      title: stepTitle('reserve'),
      reserves: RESERVES,
      selected: draftOf(req).reserveId ?? '',
      returnTo,
      backPath: backFor('reserve', returnTo),
    })
  })

  app.post('/reserve', (req, res) => {
    const returnTo = returnToOf(req.body, 'returnTo')
    const choice = readString(req.body, 'reserve')
    const { value, errors } = validateReserve(choice)
    if (wantsSave(req)) {
      if (!errors.length && value !== undefined) req.session.application = { ...draftOf(req), reserveId: value }
      res.redirect(303, '/save')
      return
    }
    if (errors.length || value === undefined) {
      res.status(400).render('reserve', {
        title: stepTitle('reserve'),
        reserves: RESERVES,
        selected: choice ?? '',
        errors,
        errorMap: toErrorMap(errors),
        returnTo,
        backPath: backFor('reserve', returnTo),
      })
      return
    }
    req.session.application = { ...draftOf(req), reserveId: value }
    res.redirect(303, destinationAfter('reserve', returnTo))
  })

  // Step 4 — start date (three-field date input).
  app.get('/start-date', (req, res) => {
    const returnTo = returnToOf(req.query, 'return')
    const date = draftOf(req).startDate
    res.render('start-date', {
      title: stepTitle('start-date'),
      day: date?.day ?? '',
      month: date?.month ?? '',
      year: date?.year ?? '',
      erroredParts: { day: false, month: false, year: false },
      returnTo,
      backPath: backFor('start-date', returnTo),
    })
  })

  app.post('/start-date', (req, res) => {
    const returnTo = returnToOf(req.body, 'returnTo')
    const raw = {
      day: readString(req.body, 'start-date-day'),
      month: readString(req.body, 'start-date-month'),
      year: readString(req.body, 'start-date-year'),
    }
    const { value, errors, erroredParts } = validateStartDate(raw, new Date())
    if (wantsSave(req)) {
      if (!errors.length && value !== undefined) req.session.application = { ...draftOf(req), startDate: value }
      res.redirect(303, '/save')
      return
    }
    if (errors.length || value === undefined) {
      res.status(400).render('start-date', {
        title: stepTitle('start-date'),
        day: raw.day ?? '',
        month: raw.month ?? '',
        year: raw.year ?? '',
        erroredParts,
        errors,
        errorMap: toErrorMap(errors),
        returnTo,
        backPath: backFor('start-date', returnTo),
      })
      return
    }
    req.session.application = { ...draftOf(req), startDate: value }
    res.redirect(303, destinationAfter('start-date', returnTo))
  })

  // Check your answers.
  app.get('/check-answers', (req, res) => {
    const draft = draftOf(req)
    if (!isComplete(draft)) {
      res.redirect(303, firstIncompletePath(draft))
      return
    }
    res.render('check-answers', {
      title: 'Check your answers before sending your application',
      answers: summaryAnswers(draft),
    })
  })

  app.post('/check-answers', (req, res) => {
    const draft = draftOf(req)
    // Defensive: never mint a reference for a half-finished application, even if the POST is forged.
    if (!isComplete(draft)) {
      res.redirect(303, firstIncompletePath(draft))
      return
    }
    const submission: SubmittedApplication = {
      applicantName: draft.applicantName!,
      speciesId: draft.speciesId!,
      reserveId: draft.reserveId!,
      startDate: draft.startDate!,
      reference: generateReference(),
      ...(draft.otherSpecies !== undefined ? { otherSpecies: draft.otherSpecies } : {}),
    }
    req.session.submission = submission
    delete req.session.application
    res.redirect(303, '/confirmation')
  })

  app.get('/confirmation', (req, res) => {
    const submission = req.session.submission
    if (!submission) {
      res.redirect(303, '/')
      return
    }
    res.render('confirmation', { title: 'Application submitted', reference: submission.reference })
  })

  // Save and come back later: pick a security question, get a return link (see saved.ts).
  const keepFor = '28 days'
  const renderSave = (res: Response, status: number, extra: Record<string, unknown> = {}): void => {
    res.status(status).render('save', {
      title: 'Save your answers and come back later',
      questions: SECURITY_QUESTIONS,
      keepFor,
      ...extra,
    })
  }

  app.get('/save', (req, res) => {
    const draft = draftOf(req)
    if (!hasAnswers(draft)) {
      res.redirect(303, firstIncompletePath(draft)) // nothing to save yet
      return
    }
    renderSave(res, 200, { backPath: firstIncompletePath(draft) }) // back to where they were
  })

  app.post('/save', (req, res) => {
    const draft = draftOf(req)
    if (!hasAnswers(draft)) {
      res.redirect(303, firstIncompletePath(draft))
      return
    }
    const question = readString(req.body, 'question') ?? ''
    const answer = readString(req.body, 'answer') ?? ''
    const errors: FieldError[] = []
    if (!questionText(question)) {
      errors.push({ field: 'question', href: `#question`, message: 'Select a security question' })
    }
    const trimmed = answer.trim()
    if (trimmed === '') {
      errors.push({ field: 'answer', href: '#answer', message: 'Enter an answer to the security question' })
    } else if (trimmed.length > 60) {
      errors.push({ field: 'answer', href: '#answer', message: 'Answer must be 60 characters or fewer' })
    }
    if (errors.length) {
      renderSave(res, 400, { errors, errorMap: toErrorMap(errors), selected: question, answer, backPath: firstIncompletePath(draft) })
      return
    }
    const { token, expiresAt } = saved.save(draft, question, answer)
    delete req.session.application
    req.session.savedLink = { token, expiresAt }
    res.redirect(303, '/saved')
  })

  app.get('/saved', (req, res) => {
    const link = req.session.savedLink
    if (!link) {
      res.redirect(303, '/')
      return
    }
    res.render('saved', {
      title: 'Your answers have been saved',
      returnUrl: `${req.protocol}://${req.get('host') ?? 'localhost'}/return/${link.token}`,
      expires: longDate(link.expiresAt),
    })
  })

  const returnGone = (res: Response): void => {
    res.status(404).render('return-gone', { title: 'This link does not work' })
  }

  app.get('/return/:token', (req, res) => {
    const questionId = saved.questionFor(req.params.token)
    const question = questionId && questionText(questionId)
    if (!question) {
      returnGone(res)
      return
    }
    res.render('return', { title: question, question })
  })

  app.post('/return/:token', (req, res, next) => {
    const token = req.params.token
    const questionId = saved.questionFor(token)
    const question = questionId && questionText(questionId)
    if (!question) {
      returnGone(res)
      return
    }
    const answer = readString(req.body, 'answer') ?? ''
    if (answer.trim() === '') {
      const errors: FieldError[] = [{ field: 'answer', href: '#answer', message: 'Enter the answer to your security question' }]
      res.status(400).render('return', { title: question, question, errors, errorMap: toErrorMap(errors) })
      return
    }
    const result = saved.resume(token, answer)
    if (!result.ok) {
      if (result.reason === 'gone') {
        returnGone(res)
        return
      }
      const tries = result.attemptsLeft === 1 ? '1 more try' : `${String(result.attemptsLeft)} more tries`
      const errors: FieldError[] = [
        { field: 'answer', href: '#answer', message: `The answer does not match. You have ${tries} before this link stops working` },
      ]
      res.status(400).render('return', { title: question, question, errors, errorMap: toErrorMap(errors) })
      return
    }
    // A fresh session for the restored answers, so a session id seen before the return is worthless.
    req.session.regenerate((err) => {
      if (err) {
        next(err)
        return
      }
      req.session.application = result.draft
      res.redirect(303, firstIncompletePath(result.draft))
    })
  })

  // The warning dialog's "Continue application" button. Any request extends the session (the cookie
  // is rolling), so this only has to reach the server; 410 tells the page the answers are already
  // gone, and it moves on to the deleted page.
  app.post('/keep-alive', (req, res) => {
    res.sendStatus(req.session.application ? 204 : 410)
  })

  // Where the answers end: "Delete your answers" in the warning dialog (the user chose to), or the
  // countdown reaching zero (?reason=timeout). A countdown in one tab can run out while the user is
  // still active in another, so a timeout with a live application is not a timeout: back to the
  // journey, answers intact.
  app.get('/answers-deleted', (req, res, next) => {
    const timedOut = readString(req.query, 'reason') === 'timeout'
    const draft = req.session.application
    if (timedOut && draft) {
      res.redirect(303, firstIncompletePath(draft))
      return
    }
    req.session.destroy((err) => {
      if (err) {
        next(err)
        return
      }
      res.clearCookie(SESSION_COOKIE)
      delete res.locals.sessionTimeout // nothing left to warn about
      res.render('answers-deleted', {
        title: timedOut ? 'For your security, we deleted your answers' : 'Your answers have been deleted',
        timedOut,
      })
    })
  })

  // A GOV.UK service lists every cookie it sets, essential ones included.
  app.get('/cookies', (_req, res) => {
    res.render('cookies', { title: 'Cookies', cookieName: SESSION_COOKIE })
  })

  // Every GOV.UK service must publish an accessibility statement — so the demo carries one too.
  app.get('/accessibility', (_req, res) => {
    res.render('accessibility', { title: 'Accessibility statement' })
  })

  // Standard GOV.UK error pages.
  app.use((_req, res) => {
    res.status(404).render('not-found', { title: 'Page not found' })
  })
  app.use((err: unknown, _req: Request, res: Response, _next: (e?: unknown) => void) => {
    console.error(err)
    res.status(500).render('problem', { title: 'Sorry, there is a problem with the service' })
  })
}

interface SummaryAnswer {
  readonly key: string
  readonly value: string
  readonly changeHref: string
  readonly changeHidden: string
}

function summaryAnswers(draft: ApplicationDraft): SummaryAnswer[] {
  const r = (path: string): string => `${path}?return=check-answers`
  return [
    { key: 'Full name', value: draft.applicantName ?? '', changeHref: r('/applicant-name'), changeHidden: 'full name' },
    { key: 'Species', value: speciesLabel(draft), changeHref: r('/species'), changeHidden: 'species' },
    { key: 'Reserve', value: reserveLabel(draft), changeHref: r('/reserve'), changeHidden: 'reserve' },
    {
      key: 'Start date',
      value: draft.startDate ? formatDate(draft.startDate.iso) : '',
      changeHref: r('/start-date'),
      changeHidden: 'start date',
    },
  ]
}

function withSpecies(draft: ApplicationDraft, value: { speciesId: string; otherSpecies?: string }): ApplicationDraft {
  const application: ApplicationDraft = { ...draft, speciesId: value.speciesId }
  if (value.otherSpecies !== undefined) application.otherSpecies = value.otherSpecies
  else delete application.otherSpecies
  return application
}
