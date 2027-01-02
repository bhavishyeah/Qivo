import { z } from "zod";
import {
  Router,
  type Router as ExpressRouter,
} from "express";

import {
  requireAuth,
  optionalAuth,
  type AuthenticatedRequest,
} from "../../middleware/auth.js";
import { verifyTurnstile } from "../../middleware/verifyTurnstile.js";

import {
  createFormSchema,
  createQuestionSchema,
  createSectionSchema,
  updateSectionSchema,
  reorderQuestionsSchema,
  reorderSectionsSchema,
  responseListQuerySchema,
  manualPaymentStatusSchema,
  submitResponseSchema,
  paymentOrderSchema,
  editResponseSchema,
  updateFormSchema,
  updateQuestionSchema,
  updateFormSettingsSchema,
  updateFormPosterSchema,
  saveAsTemplateSchema,
  reportQuerySchema,
  trackEventSchema,
  responseCheckSchema,
  saveDraftSchema,
  accessCheckSchema,
  loadDraftQuerySchema,
  deleteDraftBodySchema,
  emailDraftSchema,
} from "./form.schemas.js";

import drawRouter from "./draw.routes.js";
import { HttpError } from "../../utils/httpError.js";
import { parseRuleFilterParams } from "./answerRules.js";

import {
  createWebhookSchema,
  updateWebhookSchema,
  deliveriesQuerySchema,
} from "../webhooks/webhook.schemas.js";

import {
  listWebhooks,
  createWebhook,
  updateWebhook,
  regenerateSecret,
  deleteWebhook,
  listDeliveries,
} from "../webhooks/webhook.service.js";

import {
  closeForm,
  createForm,
  createQuestion,
  createSection,
  updateSection,
  deleteSection,
  deleteForm,
  deleteFormResponse,
  deleteFormResponses,
  setManualPaymentStatus,
  getManualPaymentSummary,
  deleteQuestion,
  duplicateForm,
  getForm,
  isWorkspacePaymentsAllowed,
  getFormAnalytics,
  getFormResponse,
  getFormResponseCount,
  getFormReport,
  recordFormStart,
  getPublicForm,
  getUploadSignatureForForm,
  getEditorUploadSignature,
  getWorkspaceStats,
  getFormVersion,
  restoreFormVersion,
  listFormResponses,
  listFormVersions,
  listForms,
  listQuestions,
  publishForm,
  reorderQuestions,
  reorderSections,
  submitFormResponse,
  editFormResponse,
  updateForm,
  updateQuestion,
  updateFormSettings,
  updateFormPoster,
  saveFormAsTemplate,
  listTemplatesForWorkspace,
  createFormFromBuiltInTemplate,
  getTemplatePreviewForWorkspace,
  createFormFromCustomTemplate,
  deleteTemplate,
  isCustomTemplateId,
  stripCustomTemplatePrefix,
  createPaymentOrder,
  checkAlreadyResponded,
  handleRazorpayWebhook,
  saveDraft,
  loadDraft,
  deleteDraftByToken,
  getRespondentSigninState,
  getMyResponse,
  checkFormAccess,
} from "./form.service.js";
import formAccessRouter from "./formAccess.routes.js";
import { ACCESS_DENIED_FLAG, createAccessGuessLimiter } from "../../middleware/authRateLimits.js";
import { recordSigninClientEvent, type ClientSigninEvent } from "./signinAnalytics.js";

import { sendResumeLinkEmail } from "../../services/email.js";

const formRouter: ExpressRouter = Router();

// Lucky draw (random winners): /api/forms/:formId/draws
formRouter.use("/:formId/draws", drawRouter);
// "Who can respond" organiser API: /api/forms/:formId/access
formRouter.use("/:formId/access", formAccessRouter);
// Failure-only limiter (wrong code / roll number) for the public gated endpoints.
const accessGuessLimiter = createAccessGuessLimiter();
/** Marks an ACCESS_DENIED so accessGuessLimiter counts this attempt as a failure. */
function flagAccessDenied(res: { locals: Record<string, unknown> }, error: unknown): void {
  if (error instanceof HttpError && error.code === "ACCESS_DENIED") {
    res.locals[ACCESS_DENIED_FLAG] = true;
  }
}

// List available templates for a workspace: built-ins + the workspace's custom
// templates. Requires auth + a workspaceId. Kept FIRST (before GET /:formId) so
// the literal `templates` segment is never captured by the :formId param.
formRouter.get(
  "/templates",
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

      const workspaceId = req.query.workspaceId;
      if (typeof workspaceId !== "string" || workspaceId.length === 0) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_WORKSPACE_ID", message: "A valid workspace ID is required." },
        });
        return;
      }

      const templates = await listTemplatesForWorkspace(workspaceId, req.user.id);

      res.json({ success: true, data: { templates } });
    } catch (error) {
      next(error);
    }
  },
);

// Read-only preview of a built-in or workspace template for a workspace member.
// Registered before GET /:formId (defensive: the literal `templates` segment).
formRouter.get(
  "/templates/:id/preview",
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
      const workspaceId = req.query.workspaceId;
      if (typeof workspaceId !== "string" || workspaceId.length === 0) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_WORKSPACE_ID", message: "A valid workspace ID is required." },
        });
        return;
      }
      const id = req.params.id;
      if (typeof id !== "string" || id.length === 0 || id.length > 100) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_TEMPLATE", message: "A valid template ID is required." },
        });
        return;
      }
      const template = await getTemplatePreviewForWorkspace(workspaceId, id, req.user.id);
      res.json({ success: true, data: { template } });
    } catch (error) {
      next(error);
    }
  },
);
// Delete a custom template. Registered BEFORE DELETE /:formId / GET /:formId so
// the literal `templates` segment isn't captured by the :formId param.
formRouter.delete(
  "/templates/:id",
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

      const id = req.params.id;
      if (typeof id !== "string" || id.length === 0) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_TEMPLATE", message: "A valid template ID is required." },
        });
        return;
      }

      await deleteTemplate(id, req.user.id);

      res.json({ success: true, data: { message: "Template deleted." } });
    } catch (error) {
      next(error);
    }
  },
);

// Aggregate stats for a workspace's admin dashboard (single request, no N+1).
formRouter.get(
  "/workspace-stats",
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

      const workspaceId = req.query.workspaceId;
      if (typeof workspaceId !== "string" || workspaceId.length === 0) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_WORKSPACE_ID", message: "A valid workspace ID is required." },
        });
        return;
      }

      const stats = await getWorkspaceStats(workspaceId, req.user.id);
      res.json({ success: true, data: stats });
    } catch (error) {
      next(error);
    }
  },
);

// Create form from template
formRouter.post(
  "/from-template",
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

      const input = createFormSchema.parse(req.body);
      const templateId = req.body.templateId;

      if (typeof templateId !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_TEMPLATE", message: "templateId is required." },
        });
        return;
      }

      // Custom (workspace) template: create from the stored snapshot with fresh
      // ids. Authorization + workspace-scoped lookup live in the service.
      if (isCustomTemplateId(templateId)) {
        const form = await createFormFromCustomTemplate({
          templateId: stripCustomTemplatePrefix(templateId),
          workspaceId: input.workspaceId,
          ownerId: req.user.id,
          title: input.title,
          ...(input.description !== undefined ? { description: input.description } : {}),
        });

        res.status(201).json({
          success: true,
          data: { form },
        });
        return;
      }

      // Built-in template: full schema copy with fresh ids and plan entitlements.
      const { form, notice } = await createFormFromBuiltInTemplate({
        templateId,
        workspaceId: input.workspaceId,
        ownerId: req.user.id,
        title: input.title,
        ...(input.description !== undefined ? { description: input.description } : {}),
      });
      res.status(201).json({
        success: true,
        data: { form, ...(notice !== undefined ? { notice } : {}) },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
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

      const input = createFormSchema.parse(req.body);

      const form = await createForm({
        workspaceId: input.workspaceId,
        ownerId: req.user.id,
        title: input.title,
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
      });

      res.status(201).json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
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

      const workspaceId = req.query.workspaceId;

      if (typeof workspaceId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_WORKSPACE_ID",
            message:
              "workspaceId query parameter is required.",
          },
        });
        return;
      }

      const forms = await listForms(
        workspaceId,
        req.user.id,
      );

      res.json({
        success: true,
        data: { forms },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/questions",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const questions = await listQuestions(
        formId,
        req.user.id,
      );

      res.json({
        success: true,
        data: { questions },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/questions",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = createQuestionSchema.parse(req.body);

      const result = await createQuestion(
        formId,
        req.user.id,
        {
          label: input.label,
          type: input.type,
          required: input.required,
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.options !== undefined
            ? { options: input.options }
            : {}),
          ...(input.settings !== undefined
            ? { settings: input.settings }
            : {}),
          ...(input.sectionId !== undefined
            ? { sectionId: input.sectionId }
            : {}),
          ...(input.imageUrl !== undefined
            ? { imageUrl: input.imageUrl }
            : {}),
          ...(input.imageAlign !== undefined
            ? { imageAlign: input.imageAlign }
            : {}),
          ...(input.imageWidth !== undefined
            ? { imageWidth: input.imageWidth }
            : {}),
          ...(input.imageCaption !== undefined
            ? { imageCaption: input.imageCaption }
            : {}),
        },
      );

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

// ─── Sections ───────────────────────────────────────────────────────────────

formRouter.post(
  "/:formId/sections",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const input = createSectionSchema.parse(req.body);
      const result = await createSection(formId, req.user.id, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.afterQuestionId !== undefined ? { afterQuestionId: input.afterQuestionId } : {}),
      });
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId/sections/:sectionId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, sectionId } = req.params;
      if (typeof formId !== "string" || typeof sectionId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "Valid form and section IDs are required." } });
        return;
      }
      const input = updateSectionSchema.parse(req.body);
      const form = await updateSection(formId, sectionId, req.user.id, {
        title: input.title,
        ...(input.jumpRules !== undefined ? { jumpRules: input.jumpRules } : {}),
      });
      res.json({ success: true, data: { form } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/sections/reorder",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const input = reorderSectionsSchema.parse(req.body);
      const form = await reorderSections(formId, req.user.id, input.sectionIds);
      res.json({ success: true, data: { form } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.delete(
  "/:formId/sections/:sectionId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, sectionId } = req.params;
      if (typeof formId !== "string" || typeof sectionId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "Valid form and section IDs are required." } });
        return;
      }
      const form = await deleteSection(formId, sectionId, req.user.id);
      res.json({ success: true, data: { form } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/questions/reorder",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = reorderQuestionsSchema.parse(req.body);

      const form = await reorderQuestions(
        formId,
        req.user.id,
        input.questionIds,
      );

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId/questions/:questionId",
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

      const { formId, questionId } = req.params;

      if (
        typeof formId !== "string" ||
        typeof questionId !== "string"
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_QUESTION_ID",
            message:
              "Valid form and question IDs are required.",
          },
        });
        return;
      }

      const input = updateQuestionSchema.parse(req.body);

      const question = await updateQuestion(
        formId,
        questionId,
        req.user.id,
        {
          ...(input.label !== undefined
            ? { label: input.label }
            : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
          ...(input.type !== undefined
            ? { type: input.type }
            : {}),
          ...(input.required !== undefined
            ? { required: input.required }
            : {}),
          ...(input.options !== undefined
            ? { options: input.options }
            : {}),
          ...(input.settings !== undefined
            ? { settings: input.settings }
            : {}),
          ...(input.conditions !== undefined
            ? { conditions: input.conditions }
            : {}),
          ...(input.conditionGroup !== undefined
            ? { conditionGroup: input.conditionGroup }
            : {}),
          ...(input.imageUrl !== undefined
            ? { imageUrl: input.imageUrl }
            : {}),
          ...(input.imageAlign !== undefined
            ? { imageAlign: input.imageAlign }
            : {}),
          ...(input.imageWidth !== undefined
            ? { imageWidth: input.imageWidth }
            : {}),
          ...(input.imageCaption !== undefined
            ? { imageCaption: input.imageCaption }
            : {}),
        },
      );

      res.json({
        success: true,
        data: question,
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.delete(
  "/:formId/questions/:questionId",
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

      const { formId, questionId } = req.params;

      if (
        typeof formId !== "string" ||
        typeof questionId !== "string"
      ) {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_QUESTION_ID",
            message:
              "Valid form and question IDs are required.",
          },
        });
        return;
      }

      await deleteQuestion(
        formId,
        questionId,
        req.user.id,
      );

      res.json({
        success: true,
        data: {
          message: "Question deleted.",
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/publish",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const form = await publishForm(
        formId,
        req.user.id,
      );

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/close",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const form = await closeForm(formId, req.user.id);

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/duplicate",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const form = await duplicateForm(formId, req.user.id);

      res.status(201).json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Save a SNAPSHOT of the form's current schema as a workspace-scoped custom
// template. The `save-as-template` suffix doesn't collide with other :formId
// routes, so position is unconstrained; kept next to duplicate for cohesion.
formRouter.post(
  "/:formId/save-as-template",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = saveAsTemplateSchema.parse(req.body);

      const template = await saveFormAsTemplate(formId, req.user.id, {
        name: input.name,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.category !== undefined ? { category: input.category } : {}),
      });

      res.status(201).json({
        success: true,
        data: { template },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/versions",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const versions = await listFormVersions(formId, req.user.id);

      res.json({
        success: true,
        data: { versions },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Preview a single version snapshot (full schema)
formRouter.get(
  "/:formId/versions/:versionNumber",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, versionNumber } = req.params;
      const parsedVersion = Number(versionNumber);
      if (typeof formId !== "string" || !Number.isInteger(parsedVersion)) {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "Valid form ID and version number are required." } });
        return;
      }
      const version = await getFormVersion(formId, parsedVersion, req.user.id);
      res.json({ success: true, data: { version } });
    } catch (error) {
      next(error);
    }
  },
);

// Restore a version snapshot onto the form as a new DRAFT
formRouter.post(
  "/:formId/versions/:versionNumber/restore",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, versionNumber } = req.params;
      const parsedVersion = Number(versionNumber);
      if (typeof formId !== "string" || !Number.isInteger(parsedVersion)) {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "Valid form ID and version number are required." } });
        return;
      }
      const form = await restoreFormVersion(formId, parsedVersion, req.user.id);
      res.json({ success: true, data: { form } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/responses",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = responseListQuerySchema.parse(
        req.query,
      );

      const listRules = parseRuleFilterParams(input.rules, input.match);
      const result = await listFormResponses(
        formId,
        req.user.id,
        {
          limit: input.limit,
          ...(input.cursor !== undefined
            ? { cursor: input.cursor }
            : {}),
          ...(input.manualStatus !== undefined
            ? { manualStatus: input.manualStatus }
            : {}),
          ...(input.winnersOnly !== undefined ? { winnersOnly: true } : {}),
          ...(input.from ? { from: new Date(input.from) } : {}),
          ...(input.to ? { to: new Date(new Date(input.to).setUTCHours(23, 59, 59, 999)) } : {}),
          ...(listRules ? { ruleFilter: listRules } : {}),
        },
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/responses/:responseId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, responseId } = req.params;
      if (typeof formId !== "string" || typeof responseId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_RESPONSE_ID", message: "Valid form and response IDs are required." } });
        return;
      }
      const response = await getFormResponse(formId, responseId, req.user.id);
      res.json({ success: true, data: { response } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.delete(
  "/:formId/responses/:responseId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, responseId } = req.params;
      if (typeof formId !== "string" || typeof responseId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_RESPONSE_ID", message: "Valid form and response IDs are required." } });
        return;
      }
      await deleteFormResponse(formId, responseId, req.user.id);
      res.json({ success: true, data: { message: "Response deleted." } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/responses/bulk-delete",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId } = req.params;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const input = z.object({ ids: z.array(z.string().min(1)).min(1).max(500) }).parse(req.body);
      const result = await deleteFormResponses(formId, input.ids, req.user.id);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  },
);
formRouter.patch(
  "/:formId/responses/:responseId/manual-payment",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, responseId } = req.params;
      if (typeof formId !== "string" || typeof responseId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_RESPONSE_ID", message: "Valid form and response IDs are required." } });
        return;
      }
      const input = manualPaymentStatusSchema.parse(req.body);
      const response = await setManualPaymentStatus(
        formId,
        responseId,
        req.user.id,
        input.status,
      );
      res.json({ success: true, data: { response } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/manual-payment-summary",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const data = await getManualPaymentSummary(formId, req.user.id);
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/responses-count",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const count = await getFormResponseCount(formId, req.user.id);
      res.json({ success: true, data: { count } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/analytics",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const analytics = await getFormAnalytics(formId, req.user.id);
      res.json({ success: true, data: analytics });
    } catch (error) {
      next(error);
    }
  },
);

// Server-side aggregated report (per-question breakdowns + analytics) so the
// client no longer fetches every response to aggregate in the browser.
formRouter.get(
  "/:formId/report",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }

      const q = reportQuerySchema.parse(req.query);

      // Normalize `to` to end-of-UTC-day so inclusivity is a server guarantee:
      // a bookmarked/midnight/date-only `to` still includes that whole day
      // (design §2.1). `from` is used as-is.
      let toDate: Date | undefined;
      if (q.to) {
        toDate = new Date(q.to);
        toDate.setUTCHours(23, 59, 59, 999);
      }

      // Assemble the filter only when all required parts are present (Zod's
      // all-or-nothing refine already guarantees this when any part is set).
      const filter =
        q.filterQuestionId && q.filterOperator
          ? {
              questionId: q.filterQuestionId,
              operator: q.filterOperator,
              ...(q.filterValue !== undefined ? { value: q.filterValue } : {}),
            }
          : undefined;

      const ruleFilter = parseRuleFilterParams(q.rules, q.match);
      if (ruleFilter && filter) {
        throw new HttpError(
          400,
          "INVALID_FILTER_RULES",
          "Use either the filter rules or the single filter, not both.",
        );
      }
      const report = await getFormReport(formId, req.user.id, {
        ...(q.from ? { from: new Date(q.from) } : {}),
        ...(toDate ? { to: toDate } : {}),
        ...(filter ? { filter } : {}),
        ...(ruleFilter ? { ruleFilter } : {}),
      });
      res.json({ success: true, data: report });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const form = await getForm(
        formId,
        req.user.id,
      );

      // Boolean only: lets the editor disable the Payments UI for workspaces
      // whose owner isn't allow-listed. Never exposes the list or any email.
      const paymentsAllowed = await isWorkspacePaymentsAllowed(
        form.workspaceId,
      );

      res.json({
        success: true,
        data: { form: { ...form, paymentsAllowed } },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId/settings",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = updateFormSettingsSchema.parse(
        req.body,
      );

      const form = await updateFormSettings(
        formId,
        req.user.id,
        input,
      );

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId/poster",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = updateFormPosterSchema.parse(req.body);
      const form = await updateFormPoster(formId, req.user.id, input);

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      const input = updateFormSchema.parse(req.body);

      const form = await updateForm(
        formId,
        req.user.id,
        {
          ...(input.title !== undefined
            ? { title: input.title }
            : {}),
          ...(input.description !== undefined
            ? { description: input.description }
            : {}),
        },
      );

      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.delete(
  "/:formId",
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

      const formId = req.params.formId;

      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }

      await deleteForm(
        formId,
        req.user.id,
      );

      res.json({
        success: true,
        data: {
          message: "Form moved to archive.",
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/public/:slug",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;

      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_SLUG",
            message: "A valid form slug is required.",
          },
        });
        return;
      }

      // The payload carries the effective sign-in switch, so it is never cached.
      res.setHeader("Cache-Control", "no-store");
      const form = await getPublicForm(slug, {
        analytics: req.query.analytics !== "off",
      });
      res.json({
        success: true,
        data: { form },
      });
    } catch (error) {
      next(error);
    }
  },
);

// Short-lived Cloudinary signature for direct browser file uploads on a public
// form. Public (respondents are anonymous) but scoped to a published form and
// covered by the public rate limiter.
formRouter.post(
  "/public/:slug/upload-signature",
  verifyTurnstile,
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const rawQuestionId: unknown = req.body?.questionId;
      const questionId =
        typeof rawQuestionId === "string" && rawQuestionId.length > 0 && rawQuestionId.length <= 100
          ? rawQuestionId
          : undefined;
      const signature = await getUploadSignatureForForm(slug, questionId);
      // Never cache signatures (they are short-lived + per-request) and stop
      // any proxy/edge from caching this path's responses.
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ success: true, data: signature });
    } catch (error) {
      next(error);
    }
  },
);

// Cloudinary signature for editor image uploads (question images, banner).
// Authenticated and edit-permission gated, so it works for DRAFT forms too.
formRouter.post(
  "/:formId/upload-signature",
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
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_ID",
            message: "A valid form ID is required.",
          },
        });
        return;
      }
      const signature = await getEditorUploadSignature(formId, req.user.id);
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ success: true, data: signature });
    } catch (error) {
      next(error);
    }
  },
);

// The signed-in account behind an optionalAuth request, if any.
function callerOf(req: AuthenticatedRequest) {
  return req.user
    ? {
        id: req.user.id,
        email: req.user.email,
        googleLinked: req.user.googleLinked,
        emailVerified: req.user.emailVerified,
        consentVersion: req.user.consentVersion ?? null,
      }
    : undefined;
}
// Runs the sign-in and access gates without creating anything, so the page can
// ask for the code or roll number before the form is filled.
formRouter.post(
  "/public/:slug/access-check",
  accessGuessLimiter,
  optionalAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const input = accessCheckSchema.parse(req.body);
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: await checkFormAccess(slug, input.access, callerOf(req)) });
    } catch (error) {
      flagAccessDenied(res, error);
      next(error);
    }
  },
);
// Effective sign-in requirement for one form (platform switch AND form switch).
// Lets an already-open page learn that a switch changed. Never cached.
formRouter.get("/public/:slug/signin-state", async (req, res, next) => {
  try {
    const slug = req.params.slug;
    if (typeof slug !== "string") {
      res.status(400).json({
        success: false,
        error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
      });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: await getRespondentSigninState(slug) });
  } catch (error) {
    next(error);
  }
});
// The signed-in respondent's own response (already-responded screen, edit entry).
formRouter.get(
  "/public/:slug/my-response",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string" || !req.user) {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const raw = req.query.responseId;
      const responseId = typeof raw === "string" && raw.length > 0 ? clientIdOrCuid(raw) : undefined;
      res.setHeader("Cache-Control", "no-store");
      res.json({ success: true, data: await getMyResponse(slug, req.user.id, responseId) });
    } catch (error) {
      next(error);
    }
  },
);
function clientIdOrCuid(value: string): string {
  // Response ids are cuids (or "c" + nanoid from the capacity path): short, URL safe.
  const parsed = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, "VALIDATION_ERROR", "Invalid response id.");
  }
  return parsed.data;
}
// Public start-event tracker. CSRF-exempt via the /public/ path convention and
// covered by publicFormLimiter. trackEventSchema accepts only event:"start",
// and recordFormStart hardcodes the written value, so this endpoint can never
// inject an arbitrary analytics event.
formRouter.post(
  "/public/:slug/track",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;

      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_SLUG",
            message: "A valid form slug is required.",
          },
        });
        return;
      }

      const input = trackEventSchema.parse(req.body);
      if (input.event === "start") {
        await recordFormStart(slug);
      } else {
        // Allow-listed client events only; signin_complete is written by the
        // server from the auth endpoints and is rejected by the schema above.
        await recordSigninClientEvent(slug, input.event as ClientSigninEvent, input.attemptId);
      }
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

// ---------------------------------------------------------------------------
// Partial save / resume later — draft endpoints.
//
// All CSRF-exempt via the /public/ path convention and covered by
// publicFormLimiter. Each shares the literal `public` segment + a distinct
// trailing literal (`/draft`, `/draft/email`), so none shadows the other public
// routes. The service re-reads the live form and gates on PUBLISHED +
// allowPartialSave; "no form", "feature off", and "unknown/expired token" all
// collapse to a generic 404 in the error handler.
// ---------------------------------------------------------------------------

// Save a draft. No token → create (returns a fresh token); valid token → update.
formRouter.post(
  "/public/:slug/draft",
  accessGuessLimiter,
  optionalAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const input = saveDraftSchema.parse(req.body);
      const data = await saveDraft(slug, input, callerOf(req));
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.status(201).json({ success: true, data });
    } catch (error) {
      flagAccessDenied(res, error);
      next(error);
    }
  },
);

// Load a draft by token (query param — a resume link is the respondent's own
// bookmarkable URL). Unknown/expired/wrong-form → 404.
formRouter.get(
  "/public/:slug/draft",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const { token } = loadDraftQuerySchema.parse(req.query);
      const data = await loadDraft(slug, token);
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

// Delete a draft by token (fired best-effort by the client after a successful
// submit so a resume link can't resurrect a submitted draft). Idempotent 204.
formRouter.delete(
  "/public/:slug/draft",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const { token } = deleteDraftBodySchema.parse(req.body);
      await deleteDraftByToken(slug, token);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

// Optionally email the resume link. Best-effort: verifies the token belongs to
// the form and is unexpired (404 otherwise) via loadDraft, then fire-and-forget
// sendResumeLinkEmail and 204 regardless of delivery outcome (never leak whether
// the address received it). The link is ALWAYS also shown on-screen.
formRouter.post(
  "/public/:slug/draft/email",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const input = emailDraftSchema.parse(req.body);
      // Confirms the token is valid + unexpired for this published, opted-in
      // form (throws DRAFT_NOT_FOUND → 404 otherwise). We only need the form's
      // title for the email body.
      await loadDraft(slug, input.token);
      const form = await getPublicForm(slug);
      void sendResumeLinkEmail(input.email, {
        formTitle: form.title,
        slug,
        token: input.token,
      }).catch(() => {});
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  },
);

// Create a Razorpay order for a payment-enabled form. The body carries only the
// respondent's answers + email, which are pre-validated before any order exists;
// the amount is computed server-side from stored settings (never from the client).
formRouter.post(
  "/public/:slug/payment/order",
  accessGuessLimiter,
  optionalAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const input = paymentOrderSchema.parse(req.body);
      const data = await createPaymentOrder(slug, {
        answers: input.answers,
        ...(input.email !== undefined ? { email: input.email } : {}),
        ...(input.requestedAmount !== undefined
          ? { requestedAmount: input.requestedAmount }
          : {}),
        ...(input.access !== undefined ? { access: input.access } : {}),
      }, callerOf(req));
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ success: true, data });
    } catch (error) {
      flagAccessDenied(res, error);
      next(error);
    }
  },
);

// Pre-Checkout duplicate pre-check. Boolean-only; no response data leaked.
formRouter.post(
  "/public/:slug/response-check",
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: { code: "INVALID_FORM_SLUG", message: "A valid form slug is required." },
        });
        return;
      }
      const input = responseCheckSchema.parse(req.body);
      const data = await checkAlreadyResponded(slug, input.email);
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  },
);

// Razorpay webhook (reconciliation). CSRF-exempt via /public/. Reads the raw
// body (captured by the global express.json verify hook) + the signature
// header. The handler throws WEBHOOK_SIGNATURE_INVALID for a bad/absent
// signature (mapped to 400 here); every other error is logged and 200'd so
// Razorpay stops retrying against a transient issue.
formRouter.post(
  "/public/razorpay/webhook",
  async (req, res) => {
    try {
      const signature = req.get("x-razorpay-signature") ?? "";
      await handleRazorpayWebhook(req.rawBody, signature, req.body);
      res.status(200).json({ success: true });
    } catch (err) {
      if (err instanceof Error && err.name === "WEBHOOK_SIGNATURE_INVALID") {
        res.status(400).json({
          success: false,
          error: {
            code: "WEBHOOK_SIGNATURE_INVALID",
            message: "Invalid signature.",
          },
        });
        return;
      }
      console.error("[razorpay] webhook handling failed:", err);
      res.status(200).json({ success: true });
    }
  },
);

formRouter.post(
  "/public/:slug/responses",
  accessGuessLimiter,
  optionalAuth,
  verifyTurnstile,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      const slug = req.params.slug;

      if (typeof slug !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_SLUG",
            message: "A valid form slug is required.",
          },
        });
        return;
      }

      const input = submitResponseSchema.parse(req.body);

      const response = await submitFormResponse(
  slug,
  {
    answers: input.answers,
    ...(input.email !== undefined
      ? { email: input.email }
      : {}),
    ...(input.metadata !== undefined
      ? { metadata: input.metadata }
      : {}),
    ...(input.payment !== undefined
      ? { payment: input.payment }
      : {}),
    ...(input.manualPayment !== undefined
      ? { manualPayment: input.manualPayment }
      : {}),
    ...(input.submissionKey !== undefined
      ? { submissionKey: input.submissionKey }
      : {}),
    ...(input.access !== undefined ? { access: input.access } : {}),
  },
  callerOf(req),
);
      // A replay of an already stored response is answered 200 (not 201) and
      // returns the same shape, with no side effects.
      res.status("replayed" in response && response.replayed ? 200 : 201).json({
        success: true,
        data: {
          response: {
            id: response.id,
            submittedAt: response.submittedAt,
          },
          ...(response.quizScore ? { quizScore: response.quizScore } : {}),
          ...(response.editToken ? { editToken: response.editToken } : {}),
        },
      });
    } catch (error) {
      flagAccessDenied(res, error);
      next(error);
    }
  },
);

formRouter.post(
  "/public/:slug/responses/:responseId/edit",
  verifyTurnstile,
  async (req, res, next) => {
    try {
      const slug = req.params.slug;
      const responseId = req.params.responseId;

      if (typeof slug !== "string" || typeof responseId !== "string") {
        res.status(400).json({
          success: false,
          error: {
            code: "INVALID_FORM_SLUG",
            message: "A valid form slug and response id are required.",
          },
        });
        return;
      }

      const input = editResponseSchema.parse(req.body);

      // The token is read from the validated body ONLY — never from a query
      // string or header — so it stays out of access/proxy logs and Referer.
      const result = await editFormResponse(
        slug,
        responseId,
        {
          answers: input.answers,
          ...(input.email !== undefined ? { email: input.email } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
        },
        input.editToken,
      );

      res.json({
        success: true,
        data: {
          response: {
            id: result.id,
            submittedAt: result.submittedAt,
          },
          ...(result.quizScore ? { quizScore: result.quizScore } : {}),
        },
      });
    } catch (error) {
      next(error);
    }
  },
);

// ─── Webhooks ─────────────────────────────────────────────────────────────
// Registered AFTER the existing /:formId/... sub-resource routes. All webhook
// paths are parameterized under :formId (no new literal root segment), so they
// neither shadow nor are shadowed by the existing literal routes. Every handler
// authorizes editor-only via getEditableForm inside the service (a VIEWER gets
// FORM_NOT_FOUND → 404, same as the other editor sub-resources).

formRouter.get(
  "/:formId/webhooks",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const webhooks = await listWebhooks(formId, req.user.id);
      res.json({ success: true, data: { webhooks } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/webhooks",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const formId = req.params.formId;
      if (typeof formId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_FORM_ID", message: "A valid form ID is required." } });
        return;
      }
      const input = createWebhookSchema.parse(req.body);
      const webhook = await createWebhook(formId, req.user.id, {
        url: input.url,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.events !== undefined ? { events: input.events } : {}),
      });
      res.status(201).json({ success: true, data: { webhook } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.patch(
  "/:formId/webhooks/:webhookId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, webhookId } = req.params;
      if (typeof formId !== "string" || typeof webhookId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WEBHOOK_ID", message: "Valid form and webhook IDs are required." } });
        return;
      }
      const input = updateWebhookSchema.parse(req.body);
      const webhook = await updateWebhook(formId, webhookId, req.user.id, {
        enabled: input.enabled,
        ...(input.events !== undefined ? { events: input.events } : {}),
      });
      res.json({ success: true, data: { webhook } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.post(
  "/:formId/webhooks/:webhookId/regenerate-secret",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, webhookId } = req.params;
      if (typeof formId !== "string" || typeof webhookId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WEBHOOK_ID", message: "Valid form and webhook IDs are required." } });
        return;
      }
      const webhook = await regenerateSecret(formId, webhookId, req.user.id);
      res.json({ success: true, data: { webhook } });
    } catch (error) {
      next(error);
    }
  },
);

formRouter.delete(
  "/:formId/webhooks/:webhookId",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, webhookId } = req.params;
      if (typeof formId !== "string" || typeof webhookId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WEBHOOK_ID", message: "Valid form and webhook IDs are required." } });
        return;
      }
      await deleteWebhook(formId, webhookId, req.user.id);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  },
);

formRouter.get(
  "/:formId/webhooks/:webhookId/deliveries",
  requireAuth,
  async (req: AuthenticatedRequest, res, next) => {
    try {
      if (!req.user) {
        res.status(401).json({ success: false, error: { code: "UNAUTHENTICATED", message: "Authentication is required." } });
        return;
      }
      const { formId, webhookId } = req.params;
      if (typeof formId !== "string" || typeof webhookId !== "string") {
        res.status(400).json({ success: false, error: { code: "INVALID_WEBHOOK_ID", message: "Valid form and webhook IDs are required." } });
        return;
      }
      const query = deliveriesQuerySchema.parse(req.query);
      const deliveries = await listDeliveries(formId, webhookId, req.user.id, { limit: query.limit });
      res.json({ success: true, data: { deliveries } });
    } catch (error) {
      next(error);
    }
  },
);

export default formRouter;