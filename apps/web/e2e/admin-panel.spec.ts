import { test, expect } from './helpers/fixtures.ts'
import { loginAs, freeEntitlements } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function adminEntitlements() {
  return { ...freeEntitlements(), isPlatformAdmin: true, bypass: true }
}

function pendingOrg() {
  return {
    id: 'org-1',
    name: 'Sunrise University',
    type: 'UNIVERSITY',
    status: 'PENDING',
    verifiedBadge: false,
    officialEmail: 'admin@sunrise.edu',
    website: 'https://sunrise.edu',
    city: 'Pune',
    state: 'Maharashtra',
    contactPersonName: 'Asha Rao',
    applicant: { id: 'user-2', name: 'Asha Rao', email: 'asha@example.com' },
    workspace: null,
    billing: null,
    paidUntil: null,
    createdAt: '2026-02-01T10:00:00.000Z',
    approvedAt: null,
    rejectionReason: null,
    suspensionReason: null,
    formIdsToMoveCount: 3,
    stats: null,
  }
}

test.describe('admin panel', () => {
  test('non-admins only see the workspace dashboard', async ({ page }) => {
    await page.goto('/admin')
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Platform admin' })).toHaveCount(0)
  })

  test('overview shows platform counts and org status tiles', async ({ page, api }) => {
    api.entitlements = adminEntitlements()
    await page.goto('/admin')

    await expect(page.getByRole('heading', { name: 'Platform admin' })).toBeVisible()
    await expect(page.getByText('Individuals')).toBeVisible()
    await expect(page.getByText('Pass holders')).toBeVisible()
    await expect(page.getByText('Forms published')).toBeVisible()
    await expect(page.getByText('Responses (7d)')).toBeVisible()
  })

  test('Pending tab lists applications and the approve modal defaults to +30 days', async ({ page, api }) => {
    api.entitlements = adminEntitlements()
    api.adminOrgs.push(pendingOrg())

    await page.goto('/admin?tab=organisations')

    await expect(page.getByRole('button', { name: 'Pending' })).toBeVisible()
    await expect(page.getByText('Sunrise University')).toBeVisible()
    await expect(page.getByText('asha@example.com')).toBeVisible()

    await page.getByRole('button', { name: 'Approve…' }).click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText(/3 form\(s\) will move/i)).toBeVisible()

    // Default paid-until is 30 days out.
    const dateInput = dialog.getByLabel('Paid until (default +30 days)')
    const value = await dateInput.inputValue()
    const days = Math.round((new Date(value).getTime() - Date.now()) / 86_400_000)
    expect(days).toBeGreaterThanOrEqual(29)
    expect(days).toBeLessThanOrEqual(31)

    await dialog.getByRole('button', { name: 'Confirm' }).click()

    const [approve] = api.callsTo('POST', /\/api\/admin\/organisations\/org-1\/approve$/)
    expect(approve?.body).toMatchObject({ paidUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T12:00:00/) })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  test('the Users tab lists users and grants a Pass', async ({ page, api }) => {
    api.entitlements = adminEntitlements()
    api.adminUsers.push({
      id: 'user-2',
      name: 'Ravi Kumar',
      email: 'ravi@example.com',
      createdAt: '2026-01-15T10:00:00.000Z',
      plan: 'FREE',
      passGrantedAt: null,
      tierNote: null,
      workspacesOwned: 1,
      activeForms: 2,
      responses: 12,
      lastSession: '2026-02-01T09:00:00.000Z',
    })

    await page.goto('/admin?tab=users')

    await expect(page.getByText('Ravi Kumar')).toBeVisible()
    await expect(page.getByText('ravi@example.com')).toBeVisible()

    await page.getByRole('button', { name: 'Grant Pass' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Grant Pass' }).last().click()

    expect(api.callsTo('POST', /\/api\/admin\/users\/user-2\/grant-pass$/)).toHaveLength(1)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})
