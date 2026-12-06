import { afterEach, describe, it, expect } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createApp, type AppOptions } from '../src/app.js'
import { SavedApplications, normaliseAnswer } from '../src/saved.js'

describe('SavedApplications', () => {
  const draft = { applicantName: 'Alex Finch', speciesId: 'kingfisher' }

  it('returns the draft for the right answer, once', () => {
    const saved = new SavedApplications()
    const { token } = saved.save(draft, 'teacher', 'Ms Heron')
    expect(saved.questionFor(token)).toBe('teacher')
    expect(saved.resume(token, '  ms   HERON ')).toEqual({ ok: true, draft })
    expect(saved.resume(token, 'Ms Heron')).toEqual({ ok: false, reason: 'gone' }) // used up
  })

  it('counts wrong answers and stops the link after five', () => {
    const saved = new SavedApplications()
    const { token } = saved.save(draft, 'teacher', 'Ms Heron')
    for (let left = 4; left >= 1; left--) {
      expect(saved.resume(token, 'Mr Crane')).toEqual({ ok: false, reason: 'wrong-answer', attemptsLeft: left })
    }
    expect(saved.resume(token, 'Mr Crane')).toEqual({ ok: false, reason: 'gone' })
    expect(saved.resume(token, 'Ms Heron')).toEqual({ ok: false, reason: 'gone' }) // even the right answer now
  })

  it('expires after 28 days', () => {
    let now = 0
    const saved = new SavedApplications({ now: () => now })
    const { token, expiresAt } = saved.save(draft, 'teacher', 'x')
    expect(expiresAt).toBe(28 * 24 * 60 * 60 * 1000)
    now = expiresAt - 1
    expect(saved.questionFor(token)).toBe('teacher')
    now = expiresAt
    expect(saved.questionFor(token)).toBeUndefined()
    expect(saved.size).toBe(0)
  })

  it('makes unguessable links, and keeps neither the answer nor the token', () => {
    const saved = new SavedApplications()
    // scrypt is deliberately slow (tens of milliseconds a hash), so 20 rather than hundreds.
    const tokens = new Set(Array.from({ length: 20 }, () => saved.save(draft, 'teacher', 'secret answer').token))
    expect(tokens.size).toBe(20)
    for (const t of tokens) expect(t).toMatch(/^[A-Za-z0-9_-]{24}$/)
    const dump = JSON.stringify([...(saved as unknown as { records: Map<string, unknown> }).records])
    expect(dump).not.toContain('secret answer')
    for (const t of tokens) expect(dump).not.toContain(t)
  })

  it('keeps a copy of the draft, not the session object itself', () => {
    const saved = new SavedApplications()
    const mutable = { applicantName: 'Alex Finch' }
    const { token } = saved.save(mutable, 'teacher', 'x')
    mutable.applicantName = 'changed'
    expect(saved.resume(token, 'x')).toEqual({ ok: true, draft: { applicantName: 'Alex Finch' } })
  })

  it('normalises answers', () => {
    expect(normaliseAnswer("  St   Mary's ")).toBe("st mary's")
  })
})

describe('save and come back later, over HTTP', () => {
  let server: Server | undefined
  afterEach(() => server?.close())

  async function start(options: AppOptions = {}): Promise<string> {
    server = createApp(options).listen(0)
    await new Promise<void>((resolve) => server!.once('listening', resolve))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  /** A tiny cookie-keeping client. */
  function client(base: string) {
    let cookie = ''
    const keep = (res: Response): Response => {
      const set = res.headers.get('set-cookie')
      if (set) cookie = set.split(';')[0] ?? cookie
      return res
    }
    return {
      get: async (path: string) => keep(await fetch(base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} })),
      post: async (path: string, data: Record<string, string>) =>
        keep(
          await fetch(base + path, {
            method: 'POST',
            redirect: 'manual',
            headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
            body: new URLSearchParams(data).toString(),
          }),
        ),
    }
  }

  async function saveFromSpecies(base: string) {
    const browser = client(base)
    await browser.post('/applicant-name', { 'applicant-name': 'Alex Finch', returnTo: '' })
    const saveButton = await browser.post('/species', { species: 'kingfisher', returnTo: '', action: 'save' })
    expect(saveButton.status).toBe(303)
    expect(saveButton.headers.get('location')).toBe('/save')
    const saved = await browser.post('/save', { question: 'first-pet', answer: 'Pip' })
    expect(saved.headers.get('location')).toBe('/saved')
    const page = await (await browser.get('/saved')).text()
    const link = /\/return\/([A-Za-z0-9_-]{24})/.exec(page)?.[1]
    expect(link).toBeDefined()
    return { browser, token: link!, page }
  }

  it('every question page offers the button; the static build does not', async () => {
    const base = await start()
    const html = await (await fetch(`${base}/applicant-name`)).text()
    expect(html).toContain('Save and come back later')
    expect(html).toMatch(/<button type="submit" value="save" name="action" class="govuk-button govuk-button--secondary"/)
    // Continue comes first, so Enter in a field continues rather than saves.
    expect(html.indexOf('Continue')).toBeLessThan(html.indexOf('Save and come back later'))
    server?.close()
    const staticBase = await start({ saveForLater: false })
    expect(await (await fetch(`${staticBase}/applicant-name`)).text()).not.toContain('Save and come back later')
  })

  it('saves the answers so far, including a valid answer on the page, and clears them from the session', async () => {
    const base = await start()
    const { browser, page } = await saveFromSpecies(base)
    expect(page).toContain('Your answers have been saved')
    expect(page).toMatch(/The link works until \d{1,2} [A-Z][a-z]+ \d{4}/)
    expect(page).toContain('A real service would email this link to you')
    // The answers are gone from this browser's session.
    expect((await browser.get('/check-answers')).headers.get('location')).toBe('/applicant-name')
  })

  it('a new browser comes back with the link and the right answer, at the next question', async () => {
    const base = await start()
    const { token } = await saveFromSpecies(base)
    const elsewhere = client(base)
    const ask = await elsewhere.get(`/return/${token}`)
    expect(await ask.text()).toContain('What was the name of your first pet?')

    const wrong = await elsewhere.post(`/return/${token}`, { answer: 'Rex' })
    expect(wrong.status).toBe(400)
    expect(await wrong.text()).toContain('The answer does not match. You have 4 more tries before this link stops working')

    const right = await elsewhere.post(`/return/${token}`, { answer: ' pip ' })
    expect(right.status).toBe(303)
    expect(right.headers.get('location')).toBe('/reserve') // name and species restored
    expect(await (await elsewhere.get('/applicant-name')).text()).toContain('value="Alex Finch"')

    // Used up.
    expect((await client(base).get(`/return/${token}`)).status).toBe(404)
  })

  it('an invalid answer on the page is not saved, but saving still works', async () => {
    const base = await start()
    const browser = client(base)
    await browser.post('/applicant-name', { 'applicant-name': 'Alex Finch', returnTo: '' })
    const res = await browser.post('/species', { species: '', returnTo: '', action: 'save' })
    expect(res.headers.get('location')).toBe('/save')
    await browser.post('/save', { question: 'teacher', answer: 'Heron' })
    const token = /\/return\/([A-Za-z0-9_-]{24})/.exec(await (await browser.get('/saved')).text())![1]!
    const back = await client(base).post(`/return/${token}`, { answer: 'heron' })
    expect(back.headers.get('location')).toBe('/species') // only the name was saved
  })

  it('the save page validates its own fields', async () => {
    const base = await start()
    const browser = client(base)
    await browser.post('/applicant-name', { 'applicant-name': 'Alex Finch', returnTo: '' })
    const res = await browser.post('/save', { question: '', answer: ' ' })
    expect(res.status).toBe(400)
    const html = await res.text()
    expect(html).toContain('Select a security question')
    expect(html).toContain('Enter an answer to the security question')
    expect(html).toContain('<title>Error:')
  })

  it('with nothing answered yet there is nothing to save', async () => {
    const base = await start()
    expect((await fetch(`${base}/save`, { redirect: 'manual' })).headers.get('location')).toBe('/applicant-name')
  })

  it('an unknown link says so', async () => {
    const base = await start()
    const res = await fetch(`${base}/return/not-a-real-link-at-all-123`)
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('This link does not work')
  })
})
