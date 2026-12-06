# ringing

[![CI](https://github.com/raby/ringing/actions/workflows/ci.yml/badge.svg)](https://github.com/raby/ringing/actions/workflows/ci.yml)

**A GOV.UK transactional service, built the GDS way.** A small "apply for a licence" journey,
rendered on the server with the [GOV.UK Design System](https://design-system.service.gov.uk/): one
question per page, a check-your-answers step, and a confirmation with a reference. It works with
JavaScript switched off, meets WCAG 2.1 AA, and every page is checked against
[axe](https://github.com/dequelabs/axe-core) in CI.

The service: *apply for a licence to ring a protected bird species at a nature reserve* (ringing
Schedule 1 birds is a genuinely licensed activity in the UK). The reserves are the same ones
[bird-platform](https://github.com/raby/bird-platform) models, so the two pieces describe one domain.

> **Not a government service.** This is a portfolio demonstration. It uses the Design System but
> deliberately does **not** wear the GOV.UK Crown, the GOV.UK logotype, the Open Government Licence or
> Crown copyright. Those belong to live services on gov.uk. See [Branding](#branding-the-honest-bit).

## Run it

```sh
npm install
npm start          # http://localhost:3000
```

```sh
npm test           # unit tests (Vitest): the journey model, validators, session and cookies
npm run test:e2e   # end-to-end (Playwright): the journey and the timeout warning, JS on and off, plus axe
npm run lint       # type-aware ESLint
npm run typecheck  # tsc --noEmit
```

## The journey

```
Start  →  Your name  →  Species  →  Reserve  →  Start date  →  Check your answers  →  Confirmation
            (text)      (radios +    (radios)    (date input)    (summary list)       (panel + ref)
                       conditional
                         reveal)
```

Each question is a `GET` to render and a `POST` to validate-then-redirect, the
[post/redirect/get](https://en.wikipedia.org/wiki/Post/Redirect/Get) pattern, so a refresh never
re-submits. Nothing in that loop needs JavaScript.

## How it is built, and why it matters

The point of the service is the GDS craft, not the code volume. In particular:

- **Progressive enhancement, for real.** The whole journey is server-rendered forms. With JavaScript
  off you still get validation, the error summary, the conditional reveal (it just shows unconditionally)
  and a confirmation. JavaScript only *enhances*, moving focus to the error summary and collapsing the
  reveal. There is an e2e test that drives the entire journey with `javaScriptEnabled: false` to keep
  that honest.
- **Accessible error handling.** Submitting with mistakes returns `400` with an error summary that
  takes focus, inline messages, and `Error:` in the page title. The three-field date input names which
  part is wrong ("must include a month") and highlights only that field, the fiddly bit the Design
  System's own guidance spends the most words on.
- **One source of truth for the journey.** Step order, the option lists and "is this application
  complete?" live in one plain-data module ([`src/journey.ts`](src/journey.ts)) with no Express or
  Nunjucks in it, which is what lets the model be unit-tested without a server.
- **Check-your-answers done properly.** "Change" links carry the user back to a question and then
  *return them to check-answers* rather than restarting the linear flow; jumping ahead to
  check-answers (or confirmation) with an unfinished application bounces back to the first gap.
- **A session timeout that warns first.** Answers are kept for 20 minutes without a request (a rolling
  cookie, so the clock restarts on every page), and the start page says so up front. Shortly before
  the limit, a timeout warning opens (the GOV.UK Design System has only a backlog item for this, so
  it follows [HMRC's service timeout pattern](https://design.tax.service.gov.uk/hmrc-design-patterns/service-timeout/)): a native modal `<dialog>` with a countdown, "Continue
  application" (a keep-alive request; Escape does the same) and "Delete your answers". Screen readers
  hear the time left when it opens and at a few checkpoints, not every second. It is progressive
  enhancement too: without JavaScript the closed dialog never shows and the server expires the
  session on its own. A countdown that runs out in one tab while another tab kept the session going
  returns to the journey with the answers intact. `SESSION_IDLE_SECONDS` and
  `SESSION_WARNING_SECONDS` change the limits.
- **A cookies page.** The service sets one cookie, `ringing_session`, and only once there is an
  answer to keep. It is essential, so there is no consent banner, but a GOV.UK service still lists it:
  name, purpose and expiry, linked from the footer.
- **Save and come back later.** Every question has the GOV.UK Design System's secondary "Save and
  come back later" button. It keeps the answers so far (and this page's answer if it is valid; saving
  never blocks on an error), then asks for a security question and answer and gives a return link that
  works for 28 days. Following MoJ Forms' "save for later", a link alone is not enough: whoever has the
  link (or the inbox it went to) also needs the answer, so a shared device does not expose an
  application. The answer is stored only as a salted scrypt hash and compared in constant time; records
  are keyed by a hash of the link's token; five wrong answers stop the link; the right answer restores
  the answers in a fresh session (so a session id from before is worthless) and uses the link up. A real
  service emails the link; this demonstration cannot, so it shows the link and says so. All plain forms:
  it works without JavaScript. ([`src/saved.ts`](src/saved.ts))
- **Server-side validation only.** `novalidate` turns off the browser's HTML5 validation so the
  server is the single gate; the validators ([`src/validation.ts`](src/validation.ts)) are pure and
  carry both the inline message and the error-summary focus target.

## Accessibility and testing

- **Unit** (Vitest): every validator branch and every journey helper.
- **End-to-end** (Playwright): the happy path, the change round-trip, the resume guard, a missing
  answer (error summary takes focus), and the full journey with JavaScript disabled. The timeout
  warning runs against a second server with the limits cut to seconds, so the tests watch the real
  cookie expiry and countdown: the warning opens with focus inside, Continue and Escape keep the
  answers, doing nothing deletes them, and without JavaScript the session still expires. Save and
  come back later runs end to end with JavaScript on and off: save mid-journey, return in a fresh
  browser, get the answer wrong (the error says how many tries are left), get it right and carry on at
  the next unanswered question, then find the link used up.
- **Automated accessibility** (axe, via Playwright): every page (start, each question, the error
  state, check-answers, confirmation, the accessibility statement, cookies, the deleted-answers page,
  the open timeout warning, the save, saved, return and link-does-not-work pages, and the 404), asserted
  against WCAG 2.1 A and AA.

One axe rule is filtered, precisely and on purpose: GOV.UK Frontend's conditional reveal adds
`aria-expanded` to the controlling radio, which axe flags as `aria-allowed-attr` because the ARIA spec
does not list that attribute for `role="radio"`. It is a
[deliberate, documented GOV.UK decision](https://github.com/alphagov/govuk-frontend/issues/979) that
ships on real services, not a barrier; the filter in
[`e2e/accessibility.spec.ts`](e2e/accessibility.spec.ts) drops only that exact finding, so anything
else still fails the build. Automated testing catches a lot but not everything; it is no substitute
for testing with disabled users.

## Branding, the honest bit

The GOV.UK Design System is open source and built for reuse; the **GOV.UK brand** is not. The Crown,
the GOV.UK logotype, the Open Government Licence and Crown copyright are reserved for live government
services on gov.uk, and the Design System's `govukHeader` / `govukFooter` hardcode them. So this demo
uses the Design System in full but swaps in a neutral service header and an honest footer, and a
`Prototype` phase banner states plainly that it is not a real service. Knowing where that line sits is
part of building for government.

## Tech

TypeScript, [Express 5](https://expressjs.com/), [Nunjucks](https://mozilla.github.io/nunjucks/) and
[`govuk-frontend`](https://www.npmjs.com/package/govuk-frontend) 6. Sessions hold the in-progress
application; a real deployment would set `SESSION_SECRET` and swap the in-memory store for a shared
one (e.g. connect-redis). The reference number on the confirmation page is random (a receipt, not a
key) because there is no datastore behind the demo.

## Project layout

```
src/
  journey.ts      the steps, the option lists, "is it complete?": plain data, no framework
  validation.ts   pure validators: the cleaned value + errors (message + focus target)
  routes.ts       GET render / POST validate-redirect for each step; the change + resume logic
  app.ts          Nunjucks + GOV.UK Frontend wiring, static assets, sessions (the composition root)
  timeout.ts      the idle limit and warning, from the environment
  saved.ts        save and come back later: return links, hashed security answers, expiry, lock-out
  public/timeout-warning.js   the warning dialog's countdown and keep-alive (the only browser script)
  views/*.njk     one template per page, extending the GOV.UK page template
test/             unit tests (Vitest)
e2e/              Playwright: journey.spec.ts (incl. no-JS), timeout.spec.ts, save-and-return.spec.ts,
                  accessibility.spec.ts (axe)
```

## Licence

[MIT](LICENSE) © Raby Whyte. Uses GOV.UK Frontend (© Crown copyright, MIT).
