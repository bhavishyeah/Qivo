import { describe, expect, it } from "vitest";

// Every page that needs a workspace goes through lib/workspaces.ts, because a
// respondent account has none until it first opens the app. A direct
// GET /api/workspaces would throw "No workspace found." for them.
const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const DIRECT_GET = /\bapi\s*\.\s*get\b[^(]*\(\s*["'`]\/api\/workspaces["'`]/;

describe("workspace listing", () => {
  it("is only done by the shared helper", () => {
    // The scan really covers the pages (guards against a glob that matches nothing).
    expect(Object.keys(sources)).toContain("/src/pages/DashboardPage.tsx");
    expect(Object.keys(sources).length).toBeGreaterThan(200);
    const offenders = Object.entries(sources)
      .filter(([path]) => !path.endsWith(".test.ts") && !path.endsWith(".test.tsx") && path !== "/src/lib/workspaces.ts")
      .filter(([, source]) => DIRECT_GET.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("the pattern catches the multi-line and generic forms used in the pages", () => {
    expect(DIRECT_GET.test('api.get<{ workspaces: W[] }>("/api/workspaces")')).toBe(true);
    expect(DIRECT_GET.test('api\n  .get<{ workspaces: Array<{ id: string }> }>("/api/workspaces")')).toBe(true);
    expect(DIRECT_GET.test('api.post<{ workspace: W }>("/api/workspaces", {')).toBe(false);
    expect(DIRECT_GET.test("api.get(`/api/workspaces/${id}`)")).toBe(false);
  });
});

describe("encoding", () => {
  it("has no byte order mark in changed web sources and keeps rupee signs out of new files", () => {
    const newFiles = Object.entries(sources).filter(([path]) =>
      /respondent|pendingSubmit|googleRedirect|consent|safeStorage|useRespondentFlow|usePendingSync|MyRegistration|GoogleCallback|registrations|webview|gis\.ts|workspaces\.ts/.test(path),
    );
    expect(newFiles.length).toBeGreaterThan(10);
    for (const [path, source] of newFiles) {
      expect(source.charCodeAt(0), path).not.toBe(0xfeff);
      // New files write the rupee sign as an escape, never as a literal or mojibake.
      expect(source, path).not.toMatch(/\u20B9|\u00E2\u201A\u00B9/);
    }
  });
});
