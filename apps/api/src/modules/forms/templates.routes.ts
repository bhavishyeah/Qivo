import { Router, type Router as ExpressRouter } from "express";
import { TEMPLATES, buildTemplatePreview, getBuiltInTemplate } from "./templates.js";
// Public, read-only built-in template gallery (no auth). Mounted at
// /api/templates behind the public rate limiters in app.ts.
const templatesRouter: ExpressRouter = Router();
const CACHE = "public, max-age=300";
templatesRouter.get("/", (_req, res) => {
  const templates = TEMPLATES.map((t) => {
    const preview = buildTemplatePreview({
      id: t.id,
      name: t.name,
      description: t.description,
      category: t.category,
      custom: false,
      paymentNote: t.paymentNote,
      schema: t.schema,
    });
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      category: t.category,
      questionCount: preview.questionCount,
      hasPayment: t.hasPayment,
      posterTagline: preview.poster.tagline,
      posterLayout: preview.poster.layout,
    };
  });
  res.set("Cache-Control", CACHE);
  res.json({ success: true, data: { templates } });
});
templatesRouter.get("/:id", (req, res) => {
  const template = getBuiltInTemplate(req.params.id ?? "");
  if (!template) {
    res.status(404).json({
      success: false,
      error: { code: "TEMPLATE_NOT_FOUND", message: "Template not found." },
    });
    return;
  }
  res.set("Cache-Control", CACHE);
  res.json({
    success: true,
    data: {
      template: buildTemplatePreview({
        id: template.id,
        name: template.name,
        description: template.description,
        category: template.category,
        custom: false,
        paymentNote: template.paymentNote,
        schema: template.schema,
      }),
    },
  });
});
export default templatesRouter;