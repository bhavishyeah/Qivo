import { Router, type Router as ExpressRouter } from "express";
import { requireAuth, type AuthenticatedRequest } from "../../middleware/auth.js";
import { createOrganisationSchema } from "./organisation.schemas.js";
import {
  applyForOrganisation,
  getMovableForms,
  getMyOrganisations,
} from "./organisation.service.js";

const organisationRouter: ExpressRouter = Router();

organisationRouter.post(
  "/",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const input = createOrganisationSchema.parse(req.body);
      const result = await applyForOrganisation(req.user.id, input);
      res.status(201).json({
        success: true,
        data: {
          organisation: result.organisation,
          droppedFormCount: result.droppedFormCount,
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

organisationRouter.get(
  "/mine",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const data = await getMyOrganisations(req.user.id);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

organisationRouter.get(
  "/movable-forms",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const data = await getMovableForms(req.user.id);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

export default organisationRouter;
