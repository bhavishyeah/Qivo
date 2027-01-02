// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TemplateGallery from "./TemplateGallery";
import TemplatePreviewModal from "./TemplatePreviewModal";
import { loginPathForTemplate, newFormPathForTemplate, type TemplatePreview, type TemplateSummary } from "../lib/templates";
vi.mock("../lib/api", () => ({
  ApiRequestError: class ApiRequestError extends Error {},
}));
const templates: TemplateSummary[] = [
  { id: "hackathon-registration", name: "Hackathon Registration", description: "Teams.", category: "Events", questionCount: 9, custom: false, hasPayment: true },
  { id: "workshop-feedback", name: "Workshop Feedback", description: null, category: "Feedback", questionCount: 1, custom: false },
  { id: "event-attendance", name: "Event Attendance", description: null, category: "Education", questionCount: 4, custom: false },
  { id: "custom:t1", name: "Mine", description: null, category: "General", questionCount: 2, custom: true },
];
afterEach(() => cleanup());
describe("TemplateGallery", () => {
  it("lists built-ins and workspace templates with counts and the fee tag", () => {
    render(<TemplateGallery templates={templates} onPreview={vi.fn()} onUse={vi.fn()} />);
    expect(screen.getByText("Hackathon Registration")).toBeTruthy();
    expect(screen.getByText("9 questions")).toBeTruthy();
    expect(screen.getByText("1 question")).toBeTruthy();
    expect(screen.getByText("Has a fee")).toBeTruthy();
    expect(screen.getByText("Your workspace templates")).toBeTruthy();
  });
  it("calls onPreview and onUse with the template", () => {
    const onPreview = vi.fn();
    const onUse = vi.fn();
    render(<TemplateGallery templates={templates} onPreview={onPreview} onUse={onUse} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Preview" })[0]!);
    fireEvent.click(screen.getAllByRole("button", { name: "Use this template" })[0]!);
    expect(onPreview).toHaveBeenCalledWith(templates[0]);
    expect(onUse).toHaveBeenCalledWith(templates[0]);
  });
  it("filters by category chip", () => {
    render(<TemplateGallery templates={templates} onPreview={vi.fn()} onUse={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Feedback" }));
    expect(screen.queryByText("Hackathon Registration")).toBeNull();
    expect(screen.getByText("Workshop Feedback")).toBeTruthy();
    expect(screen.getByText("Mine")).toBeTruthy();
  });
  it("offers Delete only on workspace templates", () => {
    const onDelete = vi.fn();
    render(<TemplateGallery templates={templates} onPreview={vi.fn()} onUse={vi.fn()} onDelete={onDelete} />);
    const buttons = screen.getAllByRole("button", { name: "Delete" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(onDelete).toHaveBeenCalledWith(templates[3]);
  });
});
describe("TemplatePreviewModal", () => {
  const preview: TemplatePreview = {
    id: "hackathon-registration",
    name: "Hackathon Registration",
    description: "Teams.",
    category: "Events",
    custom: false,
    hasPayment: true,
    paymentNote: "Registration fee of Rs 200 per team.",
    poster: { tagline: "Build something great", subheading: null, venue: null, layout: "indigo" },
    questionCount: 2,
    sections: [
      {
        title: "Team details",
        questions: [
          { label: "Team name", description: null, type: "SHORT_TEXT", required: true, options: [], scale: null },
          { label: "Team size", description: null, type: "SINGLE_CHOICE", required: false, options: ["2 members", "3 members"], scale: null },
        ],
      },
    ],
  };
  it("shows the poster line, fee note, questions and options, and uses the template", async () => {
    const load = vi.fn().mockResolvedValue(preview);
    const onUse = vi.fn();
    render(<TemplatePreviewModal template={templates[0]!} load={load} onClose={vi.fn()} onUse={onUse} />);
    await waitFor(() => expect(screen.getByText("Build something great")).toBeTruthy());
    expect(screen.getByText("Registration fee of Rs 200 per team.")).toBeTruthy();
    expect(screen.getByText("Team details")).toBeTruthy();
    expect(screen.getByText("2 members")).toBeTruthy();
    expect(load).toHaveBeenCalledWith("hackathon-registration");
    fireEvent.click(screen.getByRole("button", { name: "Use this template" }));
    expect(onUse).toHaveBeenCalledWith(templates[0]);
  });
  it("shows an error when the preview fails", async () => {
    render(
      <TemplatePreviewModal
        template={templates[0]!}
        load={vi.fn().mockRejectedValue(new Error("x"))}
        onClose={vi.fn()}
        onUse={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not load"));
  });
});
describe("template links", () => {
  it("builds the new-form path and a login link that returns to it", () => {
    expect(newFormPathForTemplate("fest-rsvp")).toBe("/forms/new?template=fest-rsvp");
    expect(loginPathForTemplate("fest-rsvp")).toBe("/login?next=%2Fforms%2Fnew%3Ftemplate%3Dfest-rsvp");
  });
});