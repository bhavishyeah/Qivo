import { test, expect } from './helpers/fixtures.ts'
import { loginAs } from './helpers/mockApi.ts'
import { chooseOption } from './helpers/select.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

test.describe('organisation registration', () => {
  test('validates required fields before anything is sent', async ({ page, api }) => {
    await page.goto('/organisations/register')

    await expect(page.getByRole('heading', { name: 'Register as an institution' })).toBeVisible()

    await page.getByRole('button', { name: 'Submit application' }).click()

    // Inline validation, no POST.
    await expect(page.getByText('Institution name must be at least 3 characters.')).toBeVisible()
    await expect(page.getByText('Please select the type of institution.')).toBeVisible()
    await expect(page.getByText('Official email is required.')).toBeVisible()
    await expect(api.callsTo('POST', /\/api\/organisations$/)).toHaveLength(0)
  })

  test('submits a valid application and shows the success state', async ({ page, api }) => {
    await page.goto('/organisations/register')

    await page.getByLabel(/Institution \/ organisation name/).fill('Sunrise University')
    await chooseOption(page, page.getByLabel('Type *', { exact: false }), 'University')
    await page.getByLabel('Official email *').fill('admin@sunrise.edu')
    await page.getByLabel('Phone number *').fill('+91 9876543210')
    await page.getByLabel('City *').fill('Pune')
    await page.getByLabel('State *').fill('Maharashtra')
    await page.getByLabel('Contact person name *').fill('Asha Rao')
    await page.getByLabel('About your institution *').fill('We are a small university running campus events and need registration forms.')
    await page.getByRole('checkbox').check()

    await page.getByRole('button', { name: 'Submit application' }).click()

    await expect(page.getByRole('heading', { name: 'Application submitted' })).toBeVisible()
    await expect(page.getByText(/usually within 2 working days/i)).toBeVisible()

    const [create] = api.callsTo('POST', /\/api\/organisations$/)
    expect(create?.body).toMatchObject({ name: 'Sunrise University', type: 'UNIVERSITY' })

    // The success state links to the applications page.
    await expect(page.getByRole('link', { name: 'View your applications' })).toHaveAttribute('href', '/organisations/mine')
  })

  test('shows the pending status card on /organisations/mine', async ({ page, api }) => {
    api.orgs.push({
      id: 'org-9',
      name: 'Sunrise University',
      status: 'PENDING',
      verifiedBadge: false,
      workspaceId: null,
      rejectionReason: null,
      suspensionReason: null,
      createdAt: '2026-02-01T10:00:00.000Z',
    })

    await page.goto('/organisations/mine')

    await expect(page.getByRole('heading', { name: 'Institution applications' })).toBeVisible()
    await expect(page.getByText('Sunrise University')).toBeVisible()
    await expect(page.getByText('Under review')).toBeVisible()
    await expect(page.getByText(/usually within 2 working days/i).first()).toBeVisible()
  })
})
