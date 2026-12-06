# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning: [SemVer](https://semver.org/).

## [0.3.0] - 2026-12-06

### Added
- **Save and come back later**: a secondary "Save and come back later" button (the GOV.UK Design
  System's wording) on every question. It saves the answers so far, plus this page's answer if valid
  (saving never blocks on an error), asks for one of three security questions and an answer, and gives a
  return link valid for 28 days. Following MoJ Forms' "save for later", returning needs the link and the
  answer, so a shared device or inbox does not expose an application. The answer is kept only as a
  salted scrypt hash and compared in constant time, records are keyed by a hash of the token, five wrong
  answers stop the link, and the right one restores the answers in a fresh session and uses the link up.
  A real service would email the link; this demonstration shows it and says so. Works without
  JavaScript. The static walkthrough leaves the button out.
- Tests: unit tests for the store (hashing, normalised answers, expiry, lock-out, single use, tokens not
  stored) and the HTTP flow; Playwright end to end with JavaScript on and off; axe on the four new pages.

## [0.2.0] - 2026-12-06

### Added
- **Session timeout warning**, following HMRC's service timeout pattern (GOV.UK has only a backlog item): answers are kept for 20 minutes without a request
  (the session cookie is now rolling), the start page says so, and a modal warning opens 2 minutes
  before the limit with a countdown, "Continue application" (Escape does the same) and "Delete your
  answers". Screen readers hear the time left when it opens and at a few checkpoints. Without
  JavaScript nothing shows and the server expires the session on its own. A deleted-answers page
  explains what happened and offers to start again; a countdown that runs out in one tab while
  another kept the session alive returns to the journey instead. `SESSION_IDLE_SECONDS` and
  `SESSION_WARNING_SECONDS` override the limits.
- **Cookies page**, linked from the footer: the one essential cookie, its purpose and its expiry.
- End-to-end tests for the timeout warning against a second server with the limits cut to seconds,
  and axe on the new pages and the open warning.

### Changed
- The session cookie is named `ringing_session` (was express-session's default, `connect.sid`) and
  expires after 20 minutes of inactivity instead of an hour after the last change to the answers.
- Node 22 or later (`engines`), tested on Node 22 and 24: Node 20 reached end of life in April 2026.

### Fixed
- Neutral icons in the page head: no GOV.UK Crown in the browser tab or on a phone's home screen.

## [0.1.0] - 2026-10-12

First release: a complete GOV.UK transactional service ("apply for a bird ringing licence") built to
the GDS way with [GOV.UK Frontend](https://www.npmjs.com/package/govuk-frontend) 6, Express 5 and
Nunjucks, in TypeScript.

### Added
- A one-thing-per-page journey (name, species, reserve, start date), then check-your-answers and a
  confirmation panel with a reference number.
- **Progressive enhancement**: the whole journey is server-rendered post/redirect/get forms that work
  with JavaScript disabled; JavaScript only enhances. An e2e test drives the journey with JS off.
- **Accessible validation**: server-side only (`novalidate`), with an error summary that takes focus,
  inline messages, `Error:` page titles, and a three-field date input that names and highlights the
  specific part that is wrong.
- **Check-your-answers craft**: "Change" links return to check-answers after an edit; a resume guard
  bounces an unfinished application back to the first unanswered question.
- GOV.UK components throughout: text input, radios with a conditional reveal, date input, error
  summary, summary list, panel, phase banner, back links, plus `404` / `500` pages and an
  accessibility statement.
- A neutral service header and an honest footer in place of the GOV.UK Crown, logotype, Open
  Government Licence and Crown copyright, which are reserved for live government services.
- **Tests**: Vitest unit tests for every validator branch and journey helper; Playwright end-to-end
  for the journey (JS on and off), the change round-trip and the resume guard; and axe (WCAG 2.1 AA)
  on every page. Type-aware ESLint and `tsc` strict typechecking gate CI across Node 20 and 22.

[0.3.0]: https://github.com/raby/ringing/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/raby/ringing/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/raby/ringing/releases/tag/v0.1.0
