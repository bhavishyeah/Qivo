import { Router, type Router as ExpressRouter } from "express";

import {
  requireAuth,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import prisma from "../../db/prisma.js";
import { createWorkspaceSchema, updateWorkspaceSchema, updateWorkspaceBrandingSchema } from "./workspace.schemas.js";
import { createWorkspace, ensurePersonalWorkspace } from "./workspace.service.js";

const workspaceRouter: ExpressRouter = Router();

workspaceRouter.get(
  "/",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: {
            code: "UNAUTHENTICATED",
            message: "Authentication is required.",
          },
        });
        return;
      }

      const memberships = await prisma.workspaceMember.findMany({
        where: {
          userId: req.user.id,
        },
        include: {
          workspace: {
            include: {
              organisation: { select: { id: true, status: true, verifiedBadge: true } },
            },
          },
        },
        orderBy: {
          joinedAt: "asc",
        },
      });

      res.json({
        success: true,
        data: {
          workspaces: memberships.map(({ role, workspace }) => ({
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            type: workspace.type,
            kind: workspace.kind,
            organisation: workspace.organisation
              ? {
                  id: workspace.organisation.id,
                  status: workspace.organisation.status,
                  verified:
                    workspace.organisation.status === "ACTIVE" &&
                    workspace.organisation.verifiedBadge,
                }
              : null,
            role,
            createdAt: workspace.createdAt,
            logoUrl: workspace.logoUrl,
            primaryColor: workspace.primaryColor,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Respondent accounts have no workspace until they first open the app. This
// creates the personal one once (idempotent, serialized per user).
workspaceRouter.post(
  "/ensure-personal",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        });
        return;
      }
      const result = await ensurePersonalWorkspace(req.user.id, req.user.name);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },
);
workspaceRouter.post(
  "/",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: {
            code: "UNAUTHENTICATED",
            message: "Authentication is required.",
          },
        });
        return;
      }

      const input = createWorkspaceSchema.parse(req.body);

      const workspace = await createWorkspace({
        name: input.name,
        ownerId: req.user.id,
      });

      res.status(201).json({
        success: true,
        data: {
          workspace: {
            id: workspace.id,
            name: workspace.name,
            slug: workspace.slug,
            type: workspace.type,
            role: "OWNER",
            createdAt: workspace.createdAt,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

workspaceRouter.get(
  "/:workspaceId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: {
            code: "UNAUTHENTICATED",
            message: "Authentication is required.",
          },
        });
        return;
      }

      const workspaceId = req.params.workspaceId;

      if (typeof workspaceId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_WORKSPACE_ID",
            message: "A valid workspace ID is required.",
          },
        });
        return;
      }

      const membership = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId,
            userId: req.user.id,
          },
        },
        include: {
          workspace: {
            include: {
              organisation: { select: { id: true, status: true, verifiedBadge: true } },
            },
          },
        },
      });

      if (!membership) {
        res.status(404).json({
          success: false,
          error: {
            code: "WORKSPACE_NOT_FOUND",
            message: "Workspace not found.",
          },
        });
        return;
      }

      res.json({
        success: true,
        data: {
          workspace: {
            id: membership.workspace.id,
            name: membership.workspace.name,
            slug: membership.workspace.slug,
            type: membership.workspace.type,
            kind: membership.workspace.kind,
            organisation: membership.workspace.organisation
              ? {
                  id: membership.workspace.organisation.id,
                  status: membership.workspace.organisation.status,
                  verified:
                    membership.workspace.organisation.status === "ACTIVE" &&
                    membership.workspace.organisation.verifiedBadge,
                }
              : null,
            role: membership.role,
            createdAt: membership.workspace.createdAt,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Rename workspace
workspaceRouter.patch(
  "/:workspaceId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }

      const workspaceId = req.params.workspaceId;
      if (typeof workspaceId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WORKSPACE_ID", message: "A valid workspace ID is required." } });
        return;
      }
      const input = updateWorkspaceSchema.parse(req.body);

      // Only OWNER/ADMIN can rename
      const membership = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: req.user.id } },
      });

      if (!membership) {
        res.status(404).json({ success: false, error: { code: "WORKSPACE_NOT_FOUND", message: "Workspace not found." } });
        return;
      }

      if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
        res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Only owners and admins can rename the workspace." } });
        return;
      }

      const workspace = await prisma.workspace.update({
        where: { id: workspaceId },
        data: { name: input.name.trim() },
      });

      res.json({ success: true, data: { workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug, type: workspace.type, role: membership.role } } });
    } catch (error) {
      next(error);
    }
  },
);

// Update workspace branding
workspaceRouter.patch(
  "/:workspaceId/branding",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }

      const workspaceId = req.params.workspaceId;
      if (typeof workspaceId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WORKSPACE_ID", message: "A valid workspace ID is required." } });
        return;
      }

      const input = updateWorkspaceBrandingSchema.parse(req.body);

      const membership = await prisma.workspaceMember.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: req.user.id } },
      });

      if (!membership || (membership.role !== "OWNER" && membership.role !== "ADMIN")) {
        res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "Only owners and admins can update branding." } });
        return;
      }

      const workspace = await prisma.workspace.update({
        where: { id: workspaceId },
        data: {
          ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
          ...(input.primaryColor !== undefined ? { primaryColor: input.primaryColor } : {}),
        },
      });

      res.json({ success: true, data: { workspace: { id: workspace.id, name: workspace.name, logoUrl: workspace.logoUrl, primaryColor: workspace.primaryColor } } });
    } catch (error) {
      next(error);
    }
  },
);

export default workspaceRouter;