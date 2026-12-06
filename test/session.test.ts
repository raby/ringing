import { afterEach, describe, it, expect } from 'vitest'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SESSION_COOKIE, createApp, type AppOptions } from '../src/app.js'
import { describeDuration, timeoutFromEnv, validTimeout } from '../src/timeout.js'

let server: Server | undefined
afterEach(() => server?.close())

async function start(options: AppOptions = {}): Promise<string> {
  server = createApp(options).listen(0)
  await new Promise<void>((resolve) => server!.once('listening', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const form = (data: Record<string, string>, cookie = ''): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  body: new URLSearchParams(data).toString(),
  redirect: 'manual',
})

/** Answer the first question, returning the session cookie (name=value). */
async function startApplication(base: string): Promise<{ cookie: string; setCookie: string }> {
  const res = await fetch(`${base}/applicant-name`, form({ 'applicant-name': 'Alex Finch', returnTo: '' }))
  const setCookie = res.headers.get('set-cookie') ?? ''
  return { cookie: setCookie.split(';')[0] ?? '', setCookie }
}

/** Seconds from now until the Set-Cookie header's Expires. */
function expiresIn(setCookie: string | null): number {
  const expires = /Expires=([^;]+)/.exec(setCookie ?? '')?.[1]
  return expires ? Math.round((Date.parse(expires) - Date.now()) / 1000) : NaN
}

const get = (url: string, cookie = ''): Promise<Response> =>
  fetch(url, { redirect: 'manual', headers: cookie ? { cookie } : {} })

describe('the session cookie', () => {
  it('is set only once there is an answer to keep, named and with a 20-minute idle expiry', async () => {
    const base = await start()
    for (const path of ['/', '/cookies', '/accessibility', '/applicant-name']) {
      expect((await get(base + path)).headers.get('set-cookie'), path).toBeNull()
    }
    const { setCookie } = await startApplication(base)
    expect(setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=`))
    expect(expiresIn(setCookie)).toBeGreaterThan(1195)
    expect(expiresIn(setCookie)).toBeLessThanOrEqual(1200)
    expect(setCookie).toMatch(/HttpOnly/)
    expect(setCookie).toMatch(/SameSite=Lax/)
  })

  it('is rolling: every request pushes the expiry out again', async () => {
    const base = await start()
    const { cookie } = await startApplication(base)
    const again = await get(`${base}/species`, cookie)
    expect(expiresIn(again.headers.get('set-cookie'))).toBeGreaterThan(1195)
  })
})

describe('the cookies page', () => {
  it('lists the one essential cookie, its purpose and its expiry, and the footer links to it', async () => {
    const base = await start()
    const html = await (await get(`${base}/cookies`)).text()
    expect(html).toContain('<h1 class="govuk-heading-xl">Cookies</h1>')
    expect(html).toContain(SESSION_COOKIE)
    expect(html).toContain('After 20 minutes of inactivity')
    expect(await (await get(`${base}/`)).text()).toContain('href="/cookies"')
  })

  it('states the configured limit, not a hard-coded one', async () => {
    const base = await start({ timeout: { idleSeconds: 30 * 60, warningSeconds: 120 } })
    expect(await (await get(`${base}/cookies`)).text()).toContain('After 30 minutes of inactivity')
    expect(await (await get(`${base}/`)).text()).toContain('if you do nothing for 30 minutes')
  })
})

describe('the timeout warning', () => {
  it('is rendered only while an application is in progress', async () => {
    const base = await start()
    expect(await (await get(`${base}/species`)).text()).not.toContain('id="timeout-warning"')
    const { cookie } = await startApplication(base)
    const html = await (await get(`${base}/species`, cookie)).text()
    expect(html).toContain('id="timeout-warning"')
    expect(html).toContain('data-idle-seconds="1200"')
    expect(html).toContain('data-warning-seconds="120"')
    expect(html).toContain('/assets/timeout-warning.js')
    expect((await get(`${base}/assets/timeout-warning.js`)).status).toBe(200)
  })

  it('can be switched off (the static export has no server to keep alive)', async () => {
    const base = await start({ timeoutWarning: false })
    const { cookie } = await startApplication(base)
    expect(await (await get(`${base}/species`, cookie)).text()).not.toContain('id="timeout-warning"')
  })

  it('keep-alive answers 204 while there are answers, 410 once they are gone', async () => {
    const base = await start()
    expect((await fetch(`${base}/keep-alive`, { method: 'POST' })).status).toBe(410)
    const { cookie } = await startApplication(base)
    const alive = await fetch(`${base}/keep-alive`, { method: 'POST', headers: { cookie } })
    expect(alive.status).toBe(204)
    expect(expiresIn(alive.headers.get('set-cookie'))).toBeGreaterThan(1195)
  })
})

describe('deleting the answers', () => {
  it('"Delete your answers" deletes them and clears the cookie', async () => {
    const base = await start()
    const { cookie } = await startApplication(base)
    const res = await get(`${base}/answers-deleted`, cookie)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Your answers have been deleted')
    expect(html).not.toContain('id="timeout-warning"')
    expect(res.headers.get('set-cookie')).toMatch(new RegExp(`^${SESSION_COOKIE}=;.*Expires=Thu, 01 Jan 1970`))
    // The old cookie no longer finds anything.
    expect((await fetch(`${base}/keep-alive`, { method: 'POST', headers: { cookie } })).status).toBe(410)
  })

  it('a timeout with no session left says so', async () => {
    const base = await start()
    const html = await (await get(`${base}/answers-deleted?reason=timeout`)).text()
    expect(html).toContain('For your security, we deleted your answers')
    expect(html).toContain('You did not do anything for 20 minutes')
  })

  it('a timeout while the session is still alive (another tab kept it going) keeps the answers', async () => {
    const base = await start()
    const { cookie } = await startApplication(base)
    const res = await get(`${base}/answers-deleted?reason=timeout`, cookie)
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe('/species')
    expect((await fetch(`${base}/keep-alive`, { method: 'POST', headers: { cookie } })).status).toBe(204)
  })
})

describe('timeout settings', () => {
  it('describes durations as the pages state them', () => {
    expect(describeDuration(1200)).toBe('20 minutes')
    expect(describeDuration(60)).toBe('1 minute')
    expect(describeDuration(45)).toBe('45 seconds')
    expect(describeDuration(1)).toBe('1 second')
  })

  it('reads the environment, ignores nonsense, and rejects a warning longer than the limit', () => {
    expect(timeoutFromEnv({})).toEqual({ idleSeconds: 1200, warningSeconds: 120 })
    expect(timeoutFromEnv({ SESSION_IDLE_SECONDS: '600', SESSION_WARNING_SECONDS: '60' })).toEqual({ idleSeconds: 600, warningSeconds: 60 })
    expect(timeoutFromEnv({ SESSION_IDLE_SECONDS: 'soon', SESSION_WARNING_SECONDS: '-5' })).toEqual({ idleSeconds: 1200, warningSeconds: 120 })
    expect(() => validTimeout({ idleSeconds: 60, warningSeconds: 60 })).toThrow(/shorter than the idle limit/)
    expect(() => createApp({ timeout: { idleSeconds: 60, warningSeconds: 90 } })).toThrow()
  })
})
