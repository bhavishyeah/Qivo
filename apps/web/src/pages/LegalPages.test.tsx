// @vitest-environment jsdom
import { afterEach, describe, it, expect } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PrivacyPage from "./PrivacyPage";
import TermsPage from "./TermsPage";
import { CONTACT_EMAIL, LEGAL_LAST_UPDATED } from "../lib/legal";

afterEach(cleanup);

describe.each([
  ["Privacy Policy", PrivacyPage],
  ["Terms of Service", TermsPage],
] as const)("%s page", (title, Page) => {
  it("renders h1, TOC links, last updated and contact email", () => {
    render(
      <MemoryRouter>
        <Page />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(`Last updated: ${LEGAL_LAST_UPDATED}`)).toBeTruthy();
    const toc = screen.getByRole("navigation", { name: "Contents" });
    const links = toc.querySelectorAll("a");
    expect(links.length).toBeGreaterThan(3);
    links.forEach((a) => {
      const id = a.getAttribute("href")!.slice(1);
      expect(document.getElementById(id)?.tagName).toBe("H2");
    });
    expect(screen.getAllByText(new RegExp(CONTACT_EMAIL)).length).toBeGreaterThan(0);
    expect(document.title).toContain(title);
  });
});

describe("PrivacyPage", () => {
  it("has the respondent requests section", () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );
    expect(document.getElementById("respondent-requests")).not.toBeNull();
  });
});


