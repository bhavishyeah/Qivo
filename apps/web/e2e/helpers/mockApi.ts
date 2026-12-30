import type { Page, Route } from '@playwright/test'

/**
 * In-memory fake of the Qivo API for the smoke suite. Every response uses the
 * real envelope: { success: true, data } or { success: false, error }.
 * Install it per test with `await installMockApi(page)`.
 */

export const TEST_USER = { id: 'user-1', name: 'Asha Rao', email: 'asha@example.com' }
export const TEST_PASSWORD = 'password123'
export const TEST_TOKEN = 'e2e-token'
export const WORKSPACE = {
  id: 'ws-1',
  name: 'Acme Workspace',
  slug: 'acme',
  type: 'PERSONAL',
  role: 'OWNER',
  createdAt: '2026-01-01T00:00:00.000Z',
}

type Json = Record<string, unknown>

export type MockQuestion = {
  id: string
  label: string
  type: string
  required: boolean
  sectionId: string
  options?: { value: string; label: string }[]
  settings?: Json
  description?: string | null
  [key: string]: unknown
}

export type MockForm = {
  id: string
  workspaceId: string
  title: string
  description: string | null
  slug: string
  status: 'DRAFT' | 'PUBLISHED'
  createdAt: string
  updatedAt: string
  settings: Json
  confirmationMessage?: string
  paymentsAllowed: boolean
  manualUpi?: Json
  /** Extra sections after the main one (ids section_2, section_3, ...). */
  extraSections?: string[]
  /** Section ids in display order (set by a sections/reorder call). */
  sectionOrder?: string[]
  /** Skip rules per section id (set by a section PATCH). */
  jumpRules?: Record<string, Json>
}

export type MockCall = { method: string; path: string; query: URLSearchParams; body: Json | null }

const SECTION_ID = 'section_main'

const TEMPLATES = [
  {
    id: 'tpl-feedback',
    name: 'Event feedback',
    description: 'Collect feedback after an event.',
    category: 'Events',
    questionCount: 2,
    custom: false,
  },
]

function defaultSettings(): Json {
  return { collectEmail: false, allowMultipleResponses: true }
}

/** A FREE-plan entitlements payload with every feature allowed. */
export function freeEntitlements(): Json {
  return {
    plan: 'FREE',
    planName: 'Qivo Free',
    accountPlan: 'FREE',
    isPlatformAdmin: false,
    bypass: false,
    workspace: { id: WORKSPACE.id, name: WORKSPACE.name, kind: 'PERSONAL' },
    organisation: null,
    billing: null,
    limits: { ownedWorkspaces: 1, activeForms: 4 },
    usage: { ownedWorkspaces: 1, activeForms: 1 },
    features: {
      createWorkspace: { allowed: true },
      createForm: { allowed: true },
      publishForm: { allowed: true },
      manualUpi: { allowed: true },
      razorpay: { allowed: true },
      webhooks: { allowed: true },
      inviteMember: { allowed: true },
    },
  }
}

/** A FREE plan already at the 4/4 active-form limit: publishing is locked. */
export function freeAtFormLimit(): Json {
  const base = freeEntitlements()
  return {
    ...base,
    usage: { ownedWorkspaces: 1, activeForms: 4 },
    features: {
      ...(base.features as Json),
      publishForm: {
        allowed: false,
        code: 'PLAN_LIMIT_REACHED',
        message: 'Free accounts can have 4 live forms. Qivo Pass lifts this.',
        requiredPlan: 'PASS',
      },
    },
  }
}

/** A PASS holder: no limits, everything allowed. */
export function passEntitlements(): Json {
  const base = freeEntitlements()
  return {
    ...base,
    plan: 'PASS',
    planName: 'Qivo Pass',
    accountPlan: 'PASS',
    limits: { ownedWorkspaces: 3, activeForms: 200 },
    features: {
      ...(base.features as Json),
    },
  }
}

/** An organisation workspace in the given billing state. */
export function orgBillingEntitlements(state: 'GRACE' | 'LAPSED'): Json {
  const now = Date.now()
  return {
    ...freeEntitlements(),
    plan: 'ORGANISATION',
    planName: 'Qivo for Institutions',
    workspace: { id: 'ws-org', name: 'Sunrise University', kind: 'ORGANISATION' },
    organisation: { id: 'org-1', name: 'Sunrise University', status: 'ACTIVE', verified: true },
    billing: {
      state,
      paidUntil: new Date(now - 2 * 86_400_000).toISOString(),
      graceEndsAt: new Date(now + (state === 'GRACE' ? 2 : -1) * 86_400_000).toISOString(),
      daysUntilDue: -2,
    },
  }
}

export class MockApi {
  forms: MockForm[] = []
  questions = new Map<string, MockQuestion[]>()
  responses = new Map<string, Json[]>()
  /** Saved lucky draws per form (newest first). Winners are the first N eligible responses (deterministic). */
  draws = new Map<string, Json[]>()
  /** GET /draws mode (the API default is multiple). */
  drawMode: 'multiple' | 'once' = 'multiple'
  /** When true the draws API answers 403 (viewer). */
  drawsForbidden = false
  reports: Json[] = []
  /** GET /api/me/entitlements payload; tests override per scenario. */
  entitlements: Json = freeEntitlements()
  /** Rows behind GET /api/organisations/mine. */
  orgs: Json[] = []
  /** Rows behind GET /api/admin/organisations (Pending tab). */
  adminOrgs: Json[] = []
  /** Payload for GET /api/admin/overview. */
  adminOverview: Json = {
    usersTotal: 12,
    individuals: 10,
    orgMembers: 2,
    passHolders: 1,
    organisations: { PENDING: 1, ACTIVE: 1, SUSPENDED: 0, REJECTED: 0 },
    newUsers7d: 3,
    newUsers30d: 6,
    formsPublished: 9,
    responses7d: 40,
  }
  /** Rows behind GET /api/admin/users. */
  adminUsers: Json[] = []
  /**
   * Respondent sign-in. Off for every form by default, so the existing public
   * form specs submit directly. Tests turn it on per form slug.
   */
  signinRequired = new Set<string>()
  /** The platform switch behind /api/admin/settings/respondent-signin. */
  platformSigninEnabled = true
  /** Consent version the signed-in account holds (null = none yet). */
  meConsentVersion: string | null = '2026-12-v1'
  /** GET /api/auth/me reports a form-signup account with no workspace. */
  respondentOnly = false
  /** Forms on which the account has already responded (one-per-account). */
  alreadyResponded = new Set<string>()
  /** Rows behind GET /api/me/registrations. */
  registrations: Json[] = []
  /** Idempotency keys already stored, by form slug. */
  submissionKeys = new Map<string, string>()
  /** Last auth request body (signup, login or google) from the sign-in prompt. */
  lastAuthBody: Json | null = null
  /** Server-written funnel events (signin_complete) are not mocked; client events land here. */
  trackEvents: Json[] = []
  /** Every API request that reached the mock, in order. */
  calls: MockCall[] = []
  /** Requests no handler knew about; the suite asserts this stays empty. */
  unhandled: string[] = []
  private counter = 0

  nextId(prefix: string): string {
    this.counter += 1
    return `${prefix}-${this.counter}`
  }

  addForm(input: Partial<MockForm> & { title: string }, questions: Omit<MockQuestion, 'id' | 'sectionId'>[] = []): MockForm {
    const id = input.id ?? this.nextId('form')
    const now = '2026-02-01T10:00:00.000Z'
    const form: MockForm = {
      id,
      workspaceId: WORKSPACE.id,
      description: null,
      slug: `slug-${id}`,
      status: 'DRAFT',
      createdAt: now,
      updatedAt: now,
      settings: defaultSettings(),
      paymentsAllowed: false,
      ...input,
    }
    this.forms.push(form)
    this.questions.set(
      id,
      questions.map((q): MockQuestion => ({ ...q, id: this.nextId('q'), sectionId: SECTION_ID }) as MockQuestion),
    )
    return form
  }

  form(id: string): MockForm {
    const found = this.forms.find((f) => f.id === id)
    if (!found) throw new Error(`mock form ${id} not found`)
    return found
  }

  questionsOf(formId: string): MockQuestion[] {
    return this.questions.get(formId) ?? []
  }

  callsTo(method: string, pathPattern: RegExp): MockCall[] {
    return this.calls.filter((c) => c.method === method && pathPattern.test(c.path))
  }

  /** Sections in display order (seeded order unless a reorder call changed it). */
  private sectionsOf(form: MockForm) {
    const base = [
      { id: SECTION_ID, title: 'Section 1' },
      ...(form.extraSections ?? []).map((title, i) => ({ id: `section_${i + 2}`, title })),
    ]
    const order = form.sectionOrder
    if (!order) return base
    return order.map((id) => base.find((s) => s.id === id)).filter((s): s is (typeof base)[number] => Boolean(s))
  }

  /** The form as the owner API returns it (schema built from the flat question list). */
  private schemaFor(form: MockForm) {
    return {
      version: 1,
      sections: this.sectionsOf(form).map((s) => ({
        ...s,
        ...(form.jumpRules?.[s.id] ? { jumpRules: form.jumpRules[s.id] } : {}),
        questions: this.questionsOf(form.id).filter((q) => q.sectionId === s.id),
      })),
      settings: form.settings,
      ...(form.confirmationMessage ? { confirmationMessage: form.confirmationMessage } : {}),
    }
  }

  ownerForm(form: MockForm) {
    return {
      id: form.id,
      workspaceId: form.workspaceId,
      title: form.title,
      description: form.description,
      slug: form.slug,
      status: form.status,
      createdAt: form.createdAt,
      updatedAt: form.updatedAt,
      paymentsAllowed: form.paymentsAllowed,
      schema: this.schemaFor(form),
    }
  }

  signinSettings(): Json {
    return {
      enabled: this.platformSigninEnabled,
      requireVerifiedEmail: false,
      updatedAt: '2026-12-10T10:00:00.000Z',
      updatedBy: { email: 'boss@example.com' },
      funnel30d: { prompted: 8, dismissed: 2, completed: 5, abandoned: 1, inProgress: 0 },
      respondentAccounts: 14,
      respondentAccounts30d: 5,
    }
  }
  publicForm(form: MockForm) {
    return {
      id: form.id,
      slug: form.slug,
      title: form.title,
      description: form.description,
      branding: { workspaceName: WORKSPACE.name },
      capacity: { enabled: false },
      respondentSignin: {
        required: this.platformSigninEnabled && this.signinRequired.has(form.slug),
        requireVerifiedEmail: false,
        consentVersion: '2026-12-v1',
      },
      ...(form.manualUpi ? { manualUpi: form.manualUpi } : {}),
      schema: this.schemaFor(form),
    }
  }

  // ---------------------------------------------------------------------------

  async handle(route: Route): Promise<void> {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const path = url.pathname

    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    }
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors })
      return
    }

    let body: Json | null = null
    const raw = request.postData()
    if (raw) {
      try {
        body = JSON.parse(raw) as Json
      } catch {
        body = null
      }
    }
    this.calls.push({ method, path, query: url.searchParams, body })

    const authed = request.headers()['authorization'] === `Bearer ${TEST_TOKEN}`
    const ok = (data: unknown, status = 200) =>
      route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify({ success: true, data }) })
    const fail = (status: number, code: string, message: string) =>
      route.fulfill({
        status,
        headers: cors,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, error: { code, message } }),
      })

    // ---- auth -----------------------------------------------------------
    if (method === 'POST' && path === '/api/auth/login') {
      if (body?.email === TEST_USER.email && body?.password === TEST_PASSWORD) {
        this.lastAuthBody = body
        const fromForm = body?.source === 'form'
        if (fromForm) this.meConsentVersion = '2026-12-v1'
        return ok({
          token: TEST_TOKEN,
          user: { ...TEST_USER, signupSource: fromForm ? 'form' : null, hasWorkspace: !fromForm, consentVersion: this.meConsentVersion },
        })
      }
      return fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password.')
    }
    if (method === 'POST' && path === '/api/auth/signup') {
      if (body?.email === 'taken@example.com') {
        return fail(409, 'EMAIL_TAKEN', 'An account with this email already exists.')
      }
      this.lastAuthBody = body
      const fromForm = body?.source === 'form'
      if (fromForm) this.meConsentVersion = '2026-12-v1'
      return ok(
        {
          token: TEST_TOKEN,
          user: {
            ...TEST_USER,
            name: String(body?.name ?? TEST_USER.name),
            signupSource: fromForm ? 'form' : null,
            hasWorkspace: !fromForm,
            consentVersion: this.meConsentVersion,
          },
        },
        201,
      )
    }
    if (method === 'POST' && path === '/api/auth/google') {
      this.lastAuthBody = body
      this.meConsentVersion = '2026-12-v1'
      return ok({
        token: TEST_TOKEN,
        user: { ...TEST_USER, signupSource: 'form', hasWorkspace: false, consentVersion: this.meConsentVersion },
      })
    }
    if (method === 'POST' && path === '/api/auth/consent') {
      this.meConsentVersion = '2026-12-v1'
      return ok({ consentAt: new Date().toISOString(), consentVersion: this.meConsentVersion })
    }
    if (method === 'GET' && path === '/api/auth/me') {
      return authed
        ? ok({
            user: {
              ...TEST_USER,
              consentVersion: this.meConsentVersion,
              signupSource: this.respondentOnly ? 'form' : null,
              hasWorkspace: !this.respondentOnly,
            },
          })
        : fail(401, 'UNAUTHORIZED', 'Not signed in.')
    }
    if (method === 'POST' && path === '/api/auth/logout') return ok({})

    // ---- public (no auth) -------------------------------------------------
    let m = path.match(/^\/api\/forms\/public\/([^/]+)$/)
    if (m && method === 'GET') {
      const form = this.forms.find((f) => f.slug === m![1] && f.status === 'PUBLISHED')
      return form ? ok({ form: this.publicForm(form) }) : fail(404, 'FORM_NOT_FOUND', 'This form was not found.')
    }
    m = path.match(/^\/api\/forms\/public\/([^/]+)\/track$/)
    if (m && method === 'POST') {
      this.trackEvents.push({ slug: m[1], ...(body ?? {}) })
      return ok({})
    }
    m = path.match(/^\/api\/forms\/public\/([^/]+)\/signin-state$/)
    if (m && method === 'GET') {
      return ok({ required: this.platformSigninEnabled && this.signinRequired.has(m[1]!) })
    }
    if (method === 'GET' && path === '/api/public/respondent-signin') return ok({ platformEnabled: this.platformSigninEnabled })
    m = path.match(/^\/api\/forms\/public\/([^/]+)\/responses$/)
    if (m && method === 'POST') {
      const form = this.forms.find((f) => f.slug === m![1])
      if (!form) return fail(404, 'FORM_NOT_FOUND', 'This form was not found.')
      const required = this.platformSigninEnabled && this.signinRequired.has(form.slug)
      if (required) {
        if (!authed) return fail(401, 'SIGNIN_REQUIRED', 'Please sign in to submit this form.')
        if (this.meConsentVersion !== '2026-12-v1') return fail(403, 'CONSENT_REQUIRED', 'Please accept first.')
        if (this.alreadyResponded.has(form.slug)) {
          return route.fulfill({
            status: 409,
            headers: cors,
            contentType: 'application/json',
            body: JSON.stringify({
              success: false,
              error: { code: 'ALREADY_RESPONDED', message: 'You have already responded to this form.', details: { responseId: 'resp-old' } },
            }),
          })
        }
        const key = typeof body?.submissionKey === 'string' ? body.submissionKey : null
        if (key && this.submissionKeys.get(form.slug) === key) {
          return ok({ response: { id: 'resp-replay', submittedAt: new Date().toISOString() } }, 200)
        }
        if (key) this.submissionKeys.set(form.slug, key)
      }
      const response = { id: this.nextId('resp'), submittedAt: new Date().toISOString() }
      const list = this.responses.get(form.id) ?? []
      list.push({ ...response, answers: body?.answers ?? {}, metadata: body?.metadata ?? null })
      this.responses.set(form.id, list)
      return ok({ response }, 201)
    }
    m = path.match(/^\/api\/public\/forms\/([^/]+)\/report$/)
    if (m && method === 'POST') {
      this.reports.push({ slug: m[1], ...(body ?? {}) })
      return ok({}, 201)
    }

    // ---- everything below needs a session ----------------------------------
    if (!authed) return fail(401, 'UNAUTHORIZED', 'Not signed in.')

    m = path.match(/^\/api\/forms\/public\/([^/]+)\/my-response$/)
    if (m && method === 'GET') {
      return this.alreadyResponded.has(m[1]!)
        ? ok({ responded: true, response: { id: 'resp-old', submittedAt: '2026-12-10T10:00:00.000Z', answers: {} } })
        : ok({ responded: false })
    }
    if (method === 'GET' && path === '/api/me/registrations') {
      return ok({ items: this.registrations, nextCursor: null })
    }
    m = path.match(/^\/api\/me\/registrations\/([^/]+)$/)
    if (m && method === 'GET') {
      const row = this.registrations.find((r) => r.responseId === m![1])
      return row
        ? ok({ ...row, questions: [{ id: 'q1', label: 'Your name', type: 'SHORT_TEXT' }], answers: { q1: 'Asha' }, editWindowEndsAt: null })
        : fail(404, 'NOT_FOUND', 'Registration not found.')
    }
    if (method === 'GET' && path === '/api/admin/settings/respondent-signin') {
      return ok(this.signinSettings())
    }
    if (method === 'PATCH' && path === '/api/admin/settings/respondent-signin') {
      if (typeof body?.enabled === 'boolean') this.platformSigninEnabled = body.enabled
      return ok(this.signinSettings())
    }
    if (method === 'GET' && path === '/api/workspaces') return ok({ workspaces: [WORKSPACE] })
    if (method === 'GET' && path === '/api/members') return ok({ members: [] })
    if (method === 'GET' && path === '/api/me/entitlements') return ok(this.entitlements)
    if (method === 'GET' && path === '/api/public/plans') {
      return ok({
        billingNote: 'Billing opens soon. Nothing is charged yet.',
        plans: [
          { id: 'FREE', name: 'Qivo Free', price: { amountInr: 0, period: null } },
          { id: 'PASS', name: 'Qivo Pass', price: { amountInr: 99, period: 'one-time' } },
          { id: 'ORGANISATION', name: 'Qivo for Institutions', price: { amountInr: 99, period: 'month' } },
        ],
      })
    }

    // ---- organisations (applicant side) -----------------------------------
    if (method === 'GET' && path === '/api/organisations/movable-forms') return ok({ forms: [] })
    if (method === 'GET' && path === '/api/organisations/mine') return ok({ organisations: this.orgs })
    if (method === 'POST' && path === '/api/organisations') {
      this.orgs.push({
        id: this.nextId('org'),
        name: String(body?.name ?? ''),
        status: 'PENDING',
        verifiedBadge: false,
        workspaceId: null,
        rejectionReason: null,
        suspensionReason: null,
        createdAt: new Date().toISOString(),
      })
      return ok({ organisation: this.orgs[this.orgs.length - 1] }, 201)
    }

    // ---- platform admin -----------------------------------------------------
    if (method === 'GET' && path === '/api/admin/overview') return ok(this.adminOverview)
    if (method === 'GET' && path === '/api/admin/organisations') {
      const status = url.searchParams.get('status')
      const rows = status ? this.adminOrgs.filter((o) => o.status === status) : this.adminOrgs
      return ok({ total: rows.length, page: 1, pageSize: 20, organisations: rows })
    }
    m = path.match(/^\/api\/admin\/organisations\/([^/]+)$/)
    if (m && method === 'GET') {
      const row = this.adminOrgs.find((o) => o.id === m![1])
      if (!row) return fail(404, 'ORG_NOT_FOUND', 'Organisation not found.')
      return ok({
        organisation: { ...row, adminNotes: null, description: 'A test institution.', country: 'IN' },
        domainMatch: true,
        billing: { state: 'TRIAL', paidUntil: null, graceEndsAt: null, daysUntilDue: null },
        members: [],
        forms: [],
        totalForms: 0,
        audit: [],
      })
    }
    m = path.match(/^\/api\/admin\/organisations\/([^/]+)\/(approve|reject|suspend|unsuspend)$/)
    if (m && method === 'POST') {
      const row = this.adminOrgs.find((o) => o.id === m![1])
      if (row) {
        if (m![2] === 'approve') { row.status = 'ACTIVE'; row.paidUntil = String(body?.paidUntil ?? '') }
        if (m![2] === 'reject') row.status = 'REJECTED'
        if (m![2] === 'suspend') row.status = 'SUSPENDED'
        if (m![2] === 'unsuspend') row.status = 'ACTIVE'
      }
      return ok({ organisation: row ?? {} })
    }
    m = path.match(/^\/api\/admin\/organisations\/([^/]+)\/(billing|notes)$/)
    if (m && method === 'PATCH') {
      const row = this.adminOrgs.find((o) => o.id === m![1])
      if (row && m![2] === 'billing' && body?.waived === true) row.billingStatus = 'WAIVED'
      return ok({ organisation: row ?? {} })
    }
    if (method === 'GET' && path === '/api/admin/users') return ok({ total: this.adminUsers.length, page: 1, pageSize: 20, users: this.adminUsers })
    m = path.match(/^\/api\/admin\/users\/([^/]+)\/(grant-pass|revoke-pass)$/)
    if (m && method === 'POST') return ok({ user: { id: m![1], passGrantedAt: m![2] === 'grant-pass' ? new Date().toISOString() : null } })
    if (method === 'GET' && path === '/api/folders') return ok({ folders: [] })
    if (method === 'GET' && path === '/api/events') return ok({ events: [] })
    if (method === 'GET' && path === '/api/notifications/unread-count') return ok({ count: 0 })
    if (method === 'GET' && path === '/api/forms/templates') return ok({ templates: TEMPLATES })

    if (method === 'GET' && path === '/api/forms') {
      const forms = this.forms.map((f) => ({
        ...this.ownerForm(f),
        responseCount: (this.responses.get(f.id) ?? []).length,
      }))
      return ok({ forms })
    }
    if (method === 'POST' && (path === '/api/forms' || path === '/api/forms/from-template')) {
      const fromTemplate = path.endsWith('from-template')
      const form = this.addForm(
        { title: String(body?.title ?? 'Untitled'), description: (body?.description as string | undefined) ?? null },
        fromTemplate
          ? [
              { label: 'How was the event?', type: 'RATING', required: true, settings: { min: 1, max: 5 } },
              { label: 'Any other comments?', type: 'LONG_TEXT', required: false },
            ]
          : [],
      )
      return ok({ form: this.ownerForm(form) }, 201)
    }

    m = path.match(/^\/api\/forms\/([^/]+)$/)
    if (m) {
      const form = this.forms.find((f) => f.id === m![1])
      if (!form) return fail(404, 'FORM_NOT_FOUND', 'Form not found.')
      if (method === 'GET') return ok({ form: this.ownerForm(form) })
      if (method === 'PATCH') {
        if (typeof body?.title === 'string') form.title = body.title
        if ('description' in (body ?? {})) form.description = (body?.description as string | null) ?? null
        return ok({ form: this.ownerForm(form) })
      }
    }

    m = path.match(/^\/api\/forms\/([^/]+)\/settings$/)
    if (m && method === 'PATCH') {
      const form = this.form(m[1]!)
      const { confirmationMessage, manualUpi, payment, ...rest } = body ?? {}
      void payment
      form.settings = { ...form.settings, ...rest }
      if (typeof confirmationMessage === 'string') form.confirmationMessage = confirmationMessage
      if (manualUpi) form.settings.manualUpi = manualUpi
      return ok({ form: this.ownerForm(form) })
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/publish$/)
    if (m && method === 'POST') {
      this.form(m[1]!).status = 'PUBLISHED'
      return ok({})
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/responses-count$/)
    if (m && method === 'GET') return ok({ count: (this.responses.get(m[1]!) ?? []).length })
    m = path.match(/^\/api\/forms\/([^/]+)\/responses$/)
    if (m && method === 'GET') {
      let list = this.responses.get(m[1]!) ?? []
      if (url.searchParams.get('winnersOnly')) {
        const won = new Set((this.draws.get(m[1]!) ?? []).flatMap((d) => d.winnerResponseIds as string[]))
        list = list.filter((r) => won.has(r.id as string))
      }
      // Newest first, each row carrying its stable submission number (oldest = 1), like the real API.
      const all = this.responses.get(m[1]!) ?? []
      const numbered = list.map((r) => ({ ...r, responseNumber: all.indexOf(r) + 1 })).reverse()
      return ok({ responses: numbered, total: list.length })
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/report$/)
    if (m && method === 'GET') {
      const list = this.responses.get(m[1]!) ?? []
      const n = list.length
      return ok({
        totalResponses: n,
        sampled: false,
        sampleCap: 5000,
        sampledCount: n,
        analytics: { views: n * 3, submissions: n, conversionRate: 33 },
        funnel: { views: n * 3, starts: n * 2, completions: n, viewToStart: 66, startToCompletion: 50, viewToCompletion: 33, filterAffectsCompletionsOnly: false },
        metrics: {
          completionRateViews: 33,
          completionRateStarts: 50,
          avgTime: { medianSeconds: 42, meanSeconds: 51, sampleSize: n },
          peakDay: null,
          sectionCompleteness: null,
        },
        range: { from: null, to: null },
        filterApplied: false,
        filter: null,
        warnings: [],
        timeSeries: [],
        questions: this.questionsOf(m[1]!).map((q) => ({ questionId: q.id, label: q.label, type: q.type, kind: 'text', answered: n, skipped: 0, sample: [] })),
      })
    }
    // ---- lucky draw ----------------------------------------------------------
    m = path.match(/^\/api\/forms\/([^/]+)\/draws(?:\/([^/]+))?(?:\/(replace))?$/)
    if (m) {
      const formId = m[1]!
      const form = this.form(formId)
      const caps = { collectsEmail: form.settings.collectEmail === true, collectsPayment: false }
      const drawList = this.draws.get(formId) ?? []
      const responses = this.responses.get(formId) ?? []
      const eligibleFor = (filters: Json) => {
        const won = new Set(drawList.flatMap((d) => d.winnerResponseIds as string[]))
        return filters.excludePreviousWinners ? responses.filter((r) => !won.has(r.id as string)) : responses
      }
      const detailsOf = (draw: Json) => ({
        draw,
        winners: (draw.winnerResponseIds as string[]).map((id, i) => {
          const r = responses.find((x) => x.id === id)
          return r
            ? { position: i + 1, responseId: id, deleted: false, responseNumber: responses.indexOf(r) + 1, submittedAt: r.submittedAt, name: null, email: (r.metadata as Json | null)?.email ?? null, answers: r.answers }
            : { position: i + 1, responseId: id, deleted: true }
        }),
      })
      const [, , drawId, action] = m
      if (this.drawsForbidden) return fail(403, 'FORBIDDEN', 'Only owners and editors can run a lucky draw.')
      if (drawId === 'settings' && method === 'PATCH') {
        this.drawMode = body?.mode === 'once' ? 'once' : 'multiple'
        return ok({ mode: this.drawMode })
      }
      if (!drawId && method === 'GET') return ok({ draws: drawList, mode: this.drawMode, ...caps })
      if (drawId === 'eligible' && method === 'GET') {
        const filters = Object.fromEntries([...url.searchParams.keys()].map((k) => [k, true]))
        return ok({ eligibleCount: eligibleFor(filters).length, ...caps })
      }
      if (!drawId && method === 'POST') {
        if (this.drawMode === 'once' && drawList.length > 0) return fail(409, 'DRAW_ALREADY_DONE', 'This form already has a lucky draw.')
        const filters = (body?.filters as Json) ?? {}
        const pool = eligibleFor(filters)
        const n = Number(body?.winnerCount ?? 1)
        if (n > pool.length) return fail(400, 'DRAW_NOT_ENOUGH_ELIGIBLE', `Only ${pool.length} responses can win.`)
        const draw = {
          id: this.nextId('draw'),
          winnerCount: n,
          eligibleCount: pool.length,
          filters,
          winnerResponseIds: pool.slice(0, n).map((r) => r.id),
          createdAt: new Date().toISOString(),
          drawnBy: TEST_USER.name,
        }
        this.draws.set(formId, [draw, ...drawList])
        return ok(detailsOf(draw), 201)
      }
      const draw = drawList.find((d) => d.id === drawId)
      if (!draw) return fail(404, 'DRAW_NOT_FOUND', 'Draw not found.')
      if (method === 'GET' && !action) return ok(detailsOf(draw))
      if (method === 'DELETE') {
        this.draws.set(formId, drawList.filter((d) => d !== draw))
        return ok({ deleted: true })
      }
      if (method === 'POST' && action === 'replace') {
        const ids = draw.winnerResponseIds as string[]
        const next = responses.find((r) => !ids.includes(r.id as string))
        if (next) ids[ids.indexOf(String(body?.responseId))] = next.id as string
        return ok(detailsOf(draw))
      }
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/versions$/)
    if (m && method === 'GET') return ok({ versions: [] })
    m = path.match(/^\/api\/forms\/([^/]+)\/shares$/)
    if (m && method === 'GET') return ok({ shares: [] })
    m = path.match(/^\/api\/forms\/([^/]+)\/webhooks$/)
    if (m && method === 'GET') return ok({ webhooks: [] })

    m = path.match(/^\/api\/forms\/([^/]+)\/sections\/reorder$/)
    if (m && method === 'POST') {
      const form = this.forms.find((f) => f.id === m![1])
      if (!form) return fail(404, 'FORM_NOT_FOUND', 'Form not found.')
      const order = (body?.sectionIds as string[] | undefined) ?? []
      form.sectionOrder = order
      const rank = new Map(order.map((id, i) => [id, i]))
      this.questions.set(form.id, [...this.questionsOf(form.id)].sort((a, b) => (rank.get(a.sectionId) ?? 0) - (rank.get(b.sectionId) ?? 0)))
      return ok({})
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/sections\/([^/]+)$/)
    if (m && method === 'PATCH') {
      const form = this.forms.find((f) => f.id === m![1])
      if (!form) return fail(404, 'FORM_NOT_FOUND', 'Form not found.')
      form.jumpRules = { ...(form.jumpRules ?? {}), [m[2]!]: (body?.jumpRules ?? []) as Json }
      return ok({})
    }

    // ---- questions ---------------------------------------------------------
    m = path.match(/^\/api\/forms\/([^/]+)\/questions$/)
    if (m) {
      const formId = m[1]!
      if (method === 'GET') return ok({ questions: this.questionsOf(formId) })
      if (method === 'POST') {
        const question: MockQuestion = {
          id: this.nextId('q'),
          label: String(body?.label ?? ''),
          type: String(body?.type ?? 'SHORT_TEXT'),
          required: body?.required === true,
          sectionId: typeof body?.sectionId === 'string' ? body.sectionId : SECTION_ID,
          ...(body?.options ? { options: body.options as MockQuestion['options'] } : {}),
          ...(body?.settings ? { settings: body.settings as Json } : {}),
        }
        this.questions.set(formId, [...this.questionsOf(formId), question])
        return ok({ question }, 201)
      }
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/questions\/reorder$/)
    if (m && method === 'POST') {
      const formId = m[1]!
      const order = (body?.questionIds as string[] | undefined) ?? []
      const byId = new Map(this.questionsOf(formId).map((q) => [q.id, q]))
      this.questions.set(formId, order.map((id) => byId.get(id)).filter((q): q is MockQuestion => Boolean(q)))
      return ok({})
    }
    m = path.match(/^\/api\/forms\/([^/]+)\/questions\/([^/]+)$/)
    if (m) {
      const [, formId, questionId] = m as unknown as [string, string, string]
      const list = this.questionsOf(formId)
      const index = list.findIndex((q) => q.id === questionId)
      if (index < 0) return fail(404, 'QUESTION_NOT_FOUND', 'Question not found.')
      if (method === 'PATCH') {
        const patch = { ...(body ?? {}) }
        for (const key of Object.keys(patch)) if (patch[key] === undefined) delete patch[key]
        list[index] = { ...list[index]!, ...patch } as MockQuestion
        return ok({ question: list[index] })
      }
      if (method === 'DELETE') {
        this.questions.set(formId, list.filter((q) => q.id !== questionId))
        return ok({})
      }
    }

    this.unhandled.push(`${method} ${path}`)
    return fail(404, 'NOT_MOCKED', `No mock for ${method} ${path}`)
  }
}

/** Intercepts every API call (fetch/XHR to a /api/ path) on the page. */
export async function installMockApi(page: Page): Promise<MockApi> {
  const api = new MockApi()
  // A returning visitor has already closed the one-time storage notice, so it never
  // covers the page in unrelated specs. The notice spec clears this on purpose.
  await page.addInitScript(() => {
    if (!window.sessionStorage.getItem('e2e_notice_cleared')) window.localStorage.setItem('qivo_storage_notice_v1', '1')
  })
  // The Google Identity script is never fetched from the network in tests; the
  // prompt falls back to its redirect button when it fails to load.
  await page.route('https://accounts.google.com/gsi/**', (route) => route.abort())
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    async (route) => {
      const type = route.request().resourceType()
      if (type !== 'fetch' && type !== 'xhr') return route.continue()
      return api.handle(route)
    },
  )
  return api
}

/** Marks the browser as logged in before the app boots. */
export async function loginAs(page: Page): Promise<void> {
  await page.addInitScript((token) => {
    window.localStorage.setItem('qivo_token', token)
  }, TEST_TOKEN)
}

export function choiceOptions(...labels: string[]): { value: string; label: string }[] {
  return labels.map((label) => ({ value: label.toLowerCase().replace(/\s+/g, '_'), label }))
}

/** Seeds a published form with the given questions, ready for the public page. */
export function addPublishedForm(
  api: MockApi,
  input: Partial<MockForm> & { title: string },
  questions: Omit<MockQuestion, 'id' | 'sectionId'>[],
): MockForm {
  return api.addForm({ status: 'PUBLISHED', ...input }, questions)
}
