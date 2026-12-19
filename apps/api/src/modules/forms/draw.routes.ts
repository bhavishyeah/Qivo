import { Router, type Router as ExpressRouter } from "express";
import rateLimit from "express-rate-limit";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { HttpError } from "../../utils/httpError.js";
import {
  countEligible,
  createDraw,
  createDrawSchema,
  deleteDraw,
  drawFiltersQuerySchema,
  getDraw,
  listDraws,
  replaceWinner,
  replaceWinnerSchema,
  drawSettingsSchema,
  setDrawMode,
} from "./draw.service.js";

/** Mounted at /api/forms/:formId/draws. Webhooks are never fired for draws. */
const drawRouter: ExpressRouter = Router({ mergeParams: true });

const drawLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req: AuthenticatedRequest) => `draw:${req.user?.id ?? "anon"}`,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many draws. Try again in an hour." } },
});

const drawSettingsLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req: AuthenticatedRequest) => `draw-settings:${req.user?.id ?? "anon"}`,
  validate: { keyGeneratorIpFallback: false },
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, error: { code: "RATE_LIMITED", message: "Too many changes. Try again in an hour." } },
});
function ids(req: AuthenticatedRequest): { userId: string; formId: string } {
  if (!req.user) throw new HttpError(401, "UNAUTHENTICATED", "Authentication is required.");
  const formId = (req.params as Record<string, string | undefined>)["formId"];
  if (typeof formId !== "string" || !formId) throw new HttpError(400, "INVALID_FORM_ID", "A valid form ID is required.");
  return { userId: req.user.id, formId };
}

function drawIdOf(req: AuthenticatedRequest): string {
  const drawId = (req.params as Record<string, string | undefined>)["drawId"];
  if (typeof drawId !== "string" || !drawId) throw new HttpError(400, "INVALID_DRAW_ID", "A valid draw ID is required.");
  return drawId;
}

drawRouter.get("/eligible", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const filters = drawFiltersQuerySchema.parse(req.query);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await countEligible(formId, userId, filters) });
  } catch (error) {
    next(error);
  }
});

drawRouter.get("/", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await listDraws(formId, userId) });
  } catch (error) {
    next(error);
  }
});

drawRouter.post("/", requireAuth, drawLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const input = createDrawSchema.parse(req.body);
    res.status(201).json({ success: true, data: await createDraw(formId, userId, input) });
  } catch (error) {
    next(error);
  }
});

drawRouter.patch("/settings", requireAuth, drawSettingsLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const input = drawSettingsSchema.parse(req.body);
    res.json({ success: true, data: await setDrawMode(formId, userId, input.mode) });
  } catch (error) {
    next(error);
  }
});
drawRouter.get("/:drawId", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await getDraw(formId, drawIdOf(req), userId) });
  } catch (error) {
    next(error);
  }
});

drawRouter.post("/:drawId/replace", requireAuth, drawLimiter, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    const input = replaceWinnerSchema.parse(req.body);
    res.json({ success: true, data: await replaceWinner(formId, drawIdOf(req), userId, input.responseId) });
  } catch (error) {
    next(error);
  }
});

drawRouter.delete("/:drawId", requireAuth, async (req: AuthenticatedRequest, res, next) => {
  try {
    const { userId, formId } = ids(req);
    res.json({ success: true, data: await deleteDraw(formId, drawIdOf(req), userId) });
  } catch (error) {
    next(error);
  }
});

export default drawRouter;
