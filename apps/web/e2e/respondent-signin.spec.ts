import { test, expect } from './helpers/fixtures.ts'
import { addPublishedForm, freeEntitlements, loginAs, TEST_PASSWORD, TEST_USER, type MockApi } from './helpers/mockApi.ts'

const SENTENCE = 'Qivo will save your name and email with this response'

function signinForm(api: MockApi, extra: Parameters<typeof addPublishedForm>[1] = { title: 'Hackathon registration' }) {
  const form = addPublishedForm(api, extra, [{ label: 'Your name', type: 'SHORT_TEXT', required: true }])
  api.signinRequired.add(form.slug)
  return form
}

async function fillAndSubmit(page: import('@playwright/test').Page) {
  await page.getByLabel(/your name/i).fill('Asha')
  await page.getByRole('button', { name: 'Submit response' }).click()
}

test.describe('respondent sign-in prompt', () => {
  test('appears on Submit (not on open), saves answers, signs up and submits automatically', async ({ page, api }) => {
    const form = signinForm(api)
    await page.goto(`/f/${form.slug}`)
    await expect(page.getByRole('heading', { name: 'Hackathon registration' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await fillAndSubmit(page)
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('consent-sentence')).toHaveText(SENTENCE)
    expect(api.callsTo('POST', /\/responses$/)).toHaveLength(0)

    // Methods stay hidden until the consent choice is made.
    await expect(dialog.getByLabel('Email')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Accept' }).click()
    await dialog.getByLabel('Full name').fill('Asha Rao')
    await dialog.getByLabel('Email').fill('asha@example.com')
    await dialog.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await dialog.getByRole('button', { name: 'Create account and submit' }).click()

    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    expect(api.lastAuthBody).toMatchObject({ source: 'form', consent: { accepted: true, version: '2026-12-v1' }, formSlug: form.slug })
    const [post] = api.callsTo('POST', /\/responses$/)
    expect(post?.body?.answers).toBeTruthy()
    expect(typeof post?.body?.submissionKey).toBe('string')
    expect(JSON.stringify(post?.body?.answers)).toContain('Asha')
  })

  test('the answers survive closing the prompt and a full reload', async ({ page, api }) => {
    const form = signinForm(api)
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByLabel(/your name/i)).toHaveValue('Asha')
    await expect(page.getByText('Your answers are saved on this device.')).toBeVisible()

    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.reload()
    await expect(page.getByLabel(/your name/i)).toHaveValue('Asha')
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('Reject keeps the form, explains why, and stops optional analytics', async ({ page, api }) => {
    const form = signinForm(api)
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    const dialog = page.getByRole('dialog')
    // The prompt's own "signin_prompt" event is sent asynchronously; wait for it
    // so the count below only measures what happens after Reject.
    await expect.poll(() => api.trackEvents.some((e) => (e as { event?: string }).event === 'signin_prompt')).toBe(true)
    const before = api.trackEvents.length
    await dialog.getByRole('button', { name: 'Reject' }).click()
    await expect(dialog.getByTestId('reject-explanation')).toContainText('cannot submit this form through Qivo without accepting')
    await page.keyboard.press('Escape')
    await expect(page.getByLabel(/your name/i)).toHaveValue('Asha')
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    expect(api.trackEvents.length).toBe(before)
    expect(api.callsTo('POST', /\/api\/auth\/(signup|login|google)$/)).toHaveLength(0)
    expect(api.callsTo('POST', /\/responses$/)).toHaveLength(0)
  })

  test('a returning account logs in through the prompt and submits', async ({ page, api }) => {
    const form = signinForm(api)
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Accept' }).click()
    await dialog.getByRole('tab', { name: 'Log in' }).click()
    await dialog.getByLabel('Email').fill(TEST_USER.email)
    await dialog.getByLabel('Password', { exact: true }).fill(TEST_PASSWORD)
    await dialog.getByRole('button', { name: 'Log in and submit' }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
  })

  test('Google redirect round trip: the form is restored and submits automatically', async ({ page, api, context }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const form = signinForm(api)
    // The Google sign-in page is replaced by an immediate redirect back with a token.
    await context.route('https://accounts.google.com/o/oauth2/v2/auth**', async (route) => {
      const url = new URL(route.request().url())
      const state = url.searchParams.get('state') ?? ''
      const back = `${url.searchParams.get('redirect_uri')}#id_token=fake-google-token&state=${state}`
      await route.fulfill({ status: 302, headers: { location: back } })
    })
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Accept' }).click()
    await dialog.getByRole('button', { name: /continue with google/i }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible({ timeout: 20_000 })
    expect(api.lastAuthBody).toMatchObject({ flow: 'redirect', source: 'form', idToken: 'fake-google-token' })
    expect(typeof api.lastAuthBody?.nonce).toBe('string')
    const posts = api.callsTo('POST', /\/responses$/)
    expect(posts).toHaveLength(1)
    expect(JSON.stringify(posts[0]?.body?.answers)).toContain('Asha')
    // The id token never stays in the URL, nor does the attempt hint once read.
    expect(page.url()).not.toContain('id_token')
    expect(page.url()).not.toContain('attempt=')
  })

  test('shows the already-responded screen when the account already submitted', async ({ page, api }) => {
    const form = signinForm(api)
    api.alreadyResponded.add(form.slug)
    await loginAs(page)
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    const card = page.getByTestId('already-responded')
    await expect(card).toBeVisible()
    await expect(card.getByRole('link', { name: 'View my response' })).toHaveAttribute('href', '/me/registrations/resp-old')
  })

  test('submits directly when the platform switch is off', async ({ page, api }) => {
    const form = signinForm(api)
    api.platformSigninEnabled = false
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    expect(api.callsTo('POST', /\/responses$/)).toHaveLength(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('a signed-in respondent sees who is submitting and the consent sentence', async ({ page, api }) => {
    const form = signinForm(api)
    await loginAs(page)
    await page.goto(`/f/${form.slug}`)
    const line = page.getByTestId('identity-line')
    await expect(line).toContainText(TEST_USER.name)
    await expect(line).toContainText(SENTENCE)
    await fillAndSubmit(page)
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    expect(api.callsTo('POST', /\/responses$/)).toHaveLength(1)
  })

  test('the storage notice shows once on public forms and says Qivo sets no cookies', async ({ page, api }) => {
    const form = signinForm(api)
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('e2e_notice_cleared')) {
        window.sessionStorage.setItem('e2e_notice_cleared', '1')
        window.localStorage.removeItem('qivo_storage_notice_v1')
      }
    })
    await page.goto(`/f/${form.slug}`)
    const notice = page.getByRole('region', { name: 'Storage notice' })
    await expect(notice).toContainText('Qivo does not set cookies')
    await notice.getByText('What is kept?').click()
    await expect(notice.getByTestId('storage-notice-copy')).toContainText('answers you have not submitted yet')
    await notice.getByRole('button', { name: 'Got it' }).click()
    await expect(notice).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Hackathon registration' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Storage notice' })).toHaveCount(0)
  })

  test('the prompt fits a 390px phone as a bottom sheet with no horizontal scroll', async ({ page, api }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const form = signinForm(api)
    await page.goto(`/f/${form.slug}`)
    await fillAndSubmit(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Accept' }).click()
    const box = await dialog.boundingBox()
    expect(box?.width).toBeLessThanOrEqual(390)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(overflow).toBe(false)
  })
})

test.describe('My registrations', () => {
  const sample = (id: string, extra: Record<string, unknown> = {}) => ({
    responseId: id,
    submittedAt: '2026-12-10T10:00:00.000Z',
    form: { slug: `slug-${id}`, title: `Event ${id}`, workspaceName: 'Robotics Club', logoUrl: null, status: 'open' },
    payment: null,
    canEdit: false,
    ...extra,
  })

  test('shows the empty state', async ({ page }) => {
    await loginAs(page)
    await page.goto('/me/registrations')
    await expect(page.getByRole('heading', { name: 'No registrations yet' })).toBeVisible()
  })

  test('lists registrations and opens the read-only detail (desktop and phone)', async ({ page, api }) => {
    await loginAs(page)
    api.registrations = [sample('a', { payment: { kind: 'razorpay', status: 'paid', amount: 50000, currency: 'INR' } }), sample('b')]
    await page.goto('/me/registrations')
    await expect(page.getByText('Event a')).toBeVisible()
    await expect(page.getByText(/Paid/)).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
    await page.getByText('Event a').click()
    await expect(page).toHaveURL(/\/me\/registrations\/a$/)
    await expect(page.locator('.reg-answers').getByText('Asha')).toBeVisible()
  })

  test('is linked from the profile menu', async ({ page }) => {
    await loginAs(page)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Profile menu' }).first().click()
    await page.getByRole('menuitem', { name: 'My registrations' }).click()
    await expect(page).toHaveURL(/\/me\/registrations$/)
  })
  test('a respondent-only account sees respondent navigation and is never given a workspace by an organiser tab', async ({ page, api }) => {
    await loginAs(page)
    api.respondentOnly = true
    const ensureCalls: string[] = []
    page.on('request', (req) => {
      if (req.url().includes('/api/workspaces')) ensureCalls.push(`${req.method()} ${new URL(req.url()).pathname}`)
    })
    await page.goto('/me/registrations')
    await expect(page.getByRole('link', { name: 'Create your first form' })).toBeVisible()
    for (const name of ['Forms', 'Folders', 'Shared with me', 'Team', 'Events', 'Audit', 'Admin']) {
      await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0)
    }
    // Typing an organiser URL lands back on My registrations.
    await page.goto('/folders')
    await expect(page).toHaveURL(/\/me\/registrations$/)
    expect(ensureCalls).toEqual([])
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('.app-bottom-nav').getByRole('link', { name: 'Registrations' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
  })
})

test.describe('switches', () => {
  test('the admin switch confirms before turning sign-in off and shows the funnel', async ({ page, api }) => {
    await loginAs(page)
    api.entitlements = { ...freeEntitlements(), isPlatformAdmin: true, bypass: true }
    await page.goto('/admin')
    const sw = page.getByRole('switch', { name: /ask respondents to sign in/i })
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByText('Prompt shown')).toBeVisible()
    await sw.click()
    await page.getByRole('button', { name: 'Turn off' }).click()
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(api.callsTo('PATCH', /\/api\/admin\/settings\/respondent-signin$/)[0]?.body).toEqual({ enabled: false })
    expect(api.platformSigninEnabled).toBe(false)
  })

  test('the editor settings panel has the per-form switch, on by default, and notes a platform pause', async ({ page, api }) => {
    await loginAs(page)
    api.platformSigninEnabled = false
    const form = api.addForm({ title: 'Quiz night', status: 'DRAFT' }, [{ label: 'Q', type: 'SHORT_TEXT', required: false }])
    await page.goto(`/forms/${form.id}/edit`)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: /Collection/ }).click()
    const toggle = page.getByLabel('Ask respondents to sign in before submitting')
    await expect(toggle).toBeChecked()
    await expect(page.getByTestId('signin-paused')).toContainText('paused platform-wide')
    await expect(page.getByText(/you see their name and email with each response/)).toBeVisible()

    // Unchanged: the key is not sent, so a stale tab cannot flip it by accident.
    await page.getByRole('button', { name: 'Save all' }).click()
    await expect(page.getByText('Settings saved.')).toBeVisible()
    expect(api.callsTo('PATCH', /\/settings$/)[0]?.body).not.toHaveProperty('requireRespondentSignin')

    await toggle.uncheck()
    await page.getByRole('button', { name: 'Save all' }).click()
    await expect.poll(() => api.callsTo('PATCH', /\/settings$/).length).toBe(2)
    expect(api.callsTo('PATCH', /\/settings$/)[1]?.body?.requireRespondentSignin).toBe(false)
  })
})
