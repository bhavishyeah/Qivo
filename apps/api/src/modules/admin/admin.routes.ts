import rateLimit from "express-rate-limit";
import { Router, type Router as ExpressRouter } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { requirePlatformAdmin, adminUser } from "../../middleware/requirePlatformAdmin.js";
import {
  listOrganisationsQuerySchema,
  listUsersQuerySchema,
  approveOrganisationSchema,
  reasonSchema,
  billingUpdateSchema,
  notesUpdateSchema,
  passNoteSchema,
} from "../organisations/organisation.schemas.js";
import {
  adminOverview,
  listOrganisations,
  getOrganisationDetail,
  approveOrganisation,
  rejectOrganisation,
  suspendOrganisation,
  unsuspendOrganisation,
  updateOrganisationBilling,
  updateOrganisationNotes,
  listAdminUsers,
  grantPass,
  revokePass,
} from "../organisations/organisation.admin.service.js";
import { getBillingOverview } from "./adminBilling.service.js";
import {
  getRespondentSigninAdmin,
  respondentSigninPatchSchema,
  updateRespondentSigninAdmin,
} from "./adminSettings.service.js";

/**
 * Platform admin API. Middleware order is fixed: requireAuth (rejects
 * anonymous callers), requirePlatformAdmin (403 fails closed), then the
 * per-user limiter — so keyGenerator can safely read req.user.id.
 */
const adminRouter: ExpressRouter = Router();

const adminLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => (req as AuthenticatedRequest).user?.id ?? req.ip ?? "unknown",
  validate: { keyGeneratorIpFallback: false },
  message: {
    success: false,
    error: { code: "RATE_LIMITED", message: "Too many admin requests. Please slow down." },
  },
});

adminRouter.use(requireAuth, requirePlatformAdmin, adminLimiter);

adminRouter.get("/overview", async (_req, res, next) => {
  try {
    res.json({ success: true, data: await adminOverview() });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/settings/respondent-signin", async (_req, res, next) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await getRespondentSigninAdmin() });
  } catch (error) {
    next(error);
  }
});
adminRouter.patch("/settings/respondent-signin", async (req, res, next) => {
  try {
    const patch = respondentSigninPatchSchema.parse(req.body ?? {});
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await updateRespondentSigninAdmin(adminUser(req).id, patch) });
  } catch (error) {
    next(error);
  }
});
adminRouter.get("/billing", async (_req, res, next) => {
  try {
    res.json({ success: true, data: await getBillingOverview() });
  } catch (error) {
    next(error);
  }
});
adminRouter.get("/organisations", async (req, res, next) => {
  try {
    const query = listOrganisationsQuerySchema.parse(req.query);
    res.json({ success: true, data: await listOrganisations(query) });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/organisations/:id", async (req, res, next) => {
  try {
    res.json({ success: true, data: await getOrganisationDetail(req.params.id) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/organisations/:id/approve", async (req, res, next) => {
  try {
    const input = approveOrganisationSchema.parse(req.body ?? {});
    const result = await approveOrganisation(req.params.id, adminUser(req), input);
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/organisations/:id/reject", async (req, res, next) => {
  try {
    const { reason } = reasonSchema.parse(req.body);
    const organisation = await rejectOrganisation(req.params.id, adminUser(req), reason);
    res.json({ success: true, data: { organisation } });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/organisations/:id/suspend", async (req, res, next) => {
  try {
    const { reason } = reasonSchema.parse(req.body);
    const organisation = await suspendOrganisation(req.params.id, adminUser(req), reason);
    res.json({ success: true, data: { organisation } });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/organisations/:id/unsuspend", async (req, res, next) => {
  try {
    const organisation = await unsuspendOrganisation(req.params.id, adminUser(req));
    res.json({ success: true, data: { organisation } });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/organisations/:id/billing", async (req, res, next) => {
  try {
    const input = billingUpdateSchema.parse(req.body);
    const organisation = await updateOrganisationBilling(req.params.id, adminUser(req), input);
    res.json({ success: true, data: { organisation } });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/organisations/:id/notes", async (req, res, next) => {
  try {
    const { adminNotes } = notesUpdateSchema.parse(req.body);
    const organisation = await updateOrganisationNotes(req.params.id, adminUser(req), adminNotes);
    res.json({ success: true, data: { organisation } });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/users", async (req, res, next) => {
  try {
    const query = listUsersQuerySchema.parse(req.query);
    res.json({ success: true, data: await listAdminUsers(query) });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/users/:id/grant-pass", async (req, res, next) => {
  try {
    const { note } = passNoteSchema.parse(req.body ?? {});
    const user = await grantPass(req.params.id, adminUser(req), note);
    res.json({ success: true, data: { user: { id: user.id, passGrantedAt: user.passGrantedAt } } });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/users/:id/revoke-pass", async (req, res, next) => {
  try {
    const { note } = passNoteSchema.parse(req.body ?? {});
    const user = await revokePass(req.params.id, adminUser(req), note);
    res.json({ success: true, data: { user: { id: user.id, passGrantedAt: user.passGrantedAt } } });
  } catch (error) {
    next(error);
  }
});

export default adminRouter;
