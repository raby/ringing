// The GOV.UK session timeout warning, as progressive enhancement (the markup and why are in
// layout.njk). The server deletes the answers after a period without a request; this counts the
// same period from page load, opens a modal warning shortly before it ends, and either keeps the
// session alive ("Continue application", or Escape) or moves on to the deleted-answers page.

const dialog = document.getElementById('timeout-warning')
if (dialog instanceof HTMLDialogElement && typeof dialog.showModal === 'function') start(dialog)

/** Exact time left: "2 minutes", "1 minute 59 seconds", "10 seconds". Never rounded up. */
function words(seconds) {
  const unit = (n, name) => `${n} ${name}${n === 1 ? '' : 's'}`
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  if (m === 0) return unit(s, 'second')
  return s === 0 ? unit(m, 'minute') : `${unit(m, 'minute')} ${unit(s, 'second')}`
}

/** When the spoken countdown is announced: each whole minute, then at 30 and 10 seconds. */
const isCheckpoint = (seconds) => seconds % 60 === 0 || seconds === 30 || seconds === 10

function start(dialog) {
  const idleMs = Number(dialog.dataset.idleSeconds) * 1000
  const warningMs = Number(dialog.dataset.warningSeconds) * 1000
  const countdown = dialog.querySelector('[data-timeout-countdown]')
  const countdownText = dialog.querySelector('[data-timeout-countdown-text]')
  const announce = dialog.querySelector('[data-timeout-announce]')
  const continueButton = dialog.querySelector('[data-timeout-continue]')
  const deletedUrl = '/answers-deleted?reason=timeout'

  let expiresAt = 0
  let warnTimer = 0
  let tick = 0

  function schedule() {
    expiresAt = Date.now() + idleMs
    clearTimeout(warnTimer)
    clearInterval(tick)
    warnTimer = setTimeout(open, idleMs - warningMs)
  }

  function secondsLeft() {
    return Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
  }

  function open() {
    const left = secondsLeft()
    announce.textContent = ''
    countdownText.textContent = words(left) // read with the dialog, as its description
    if (!update()) return
    dialog.showModal()
    tick = setInterval(update, 1000)
  }

  // The visible countdown changes every second but is hidden from screen readers, which would
  // otherwise hear it every second; they get the time left at a few checkpoints instead.
  let lastSpoken = 0
  function update() {
    const left = secondsLeft()
    if (left === 0) {
      clearInterval(tick)
      location.assign(deletedUrl)
      return false
    }
    countdown.textContent = words(left)
    if (dialog.open && isCheckpoint(left) && left !== lastSpoken) {
      lastSpoken = left
      countdownText.textContent = words(left)
      announce.textContent = `We will delete your answers in ${words(left)}.`
    }
    return true
  }

  async function keepAlive() {
    let status
    try {
      status = (await fetch('/keep-alive', { method: 'POST', credentials: 'same-origin' })).status
    } catch {
      return // offline: leave the warning up and the countdown running
    }
    if (status === 410) {
      clearInterval(tick)
      location.assign(deletedUrl)
    } else if (status >= 200 && status < 300) {
      dialog.close()
      schedule()
    }
  }

  continueButton.addEventListener('click', () => void keepAlive())
  // Escape would close the dialog with the countdown still running; treat it as "continue" instead.
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    void keepAlive()
  })
  // Timers stall in a sleeping laptop or a background tab; catch up as soon as the page is seen again.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (dialog.open) update()
    else if (Date.now() >= expiresAt - warningMs) {
      clearTimeout(warnTimer)
      open()
    }
  })

  schedule()
}
