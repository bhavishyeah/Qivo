import { Router, type Router as ExpressRouter } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { HttpError } from "../../utils/httpError.js";
import {
  getAccessConfig,
  getRollAttendance,
  replaceAccessEntries,
  replaceEntriesSchema,
  setAccessConfig,
  setAccessSchema,
} from "./formAccess.admin.js";

/** Mounted at /api/forms/:formId/access. Viewers and non-members get the 404 of getEditableForm. */
const formAccessRouter: ExpressRouter = Router({ mergeParams: true });

function ids(req: AuthenticatedRequest): { userId: string; formId: string } {
  if (!req.user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
  const formId = (req.params as Record<string, string | undefined>)["formId"];
  if (typeof formId !== "string" || !formId) throw new HttpError(400, "INVALID_FORM_ID", "A valid form ID is required.");
  return { userId: req.user.id, formId };
}

formAccessRouter.get("/", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await getAccessConfig(formId, userId) });
  } catch (error) {
    next(error);
  }
});

formAccessRouter.put("/", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const input = setAccessSchema.parse(req.body);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await setAccessConfig(formId, userId, input) });
  } catch (error) {
    next(error);
  }
});

formAccessRouter.put("/entries", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const input = replaceEntriesSchema.parse(req.body);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await replaceAccessEntries(formId, userId, input) });
  } catch (error) {
    next(error);
  }
});

formAccessRouter.get("/attendance", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await getRollAttendance(formId, userId) });
  } catch (error) {
    next(error);
  }
});

export default formAccessRouter;