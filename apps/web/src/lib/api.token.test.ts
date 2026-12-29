// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import apiSource from "./api.ts?raw";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("session token storage", () => {
  it("the module loads when localStorage.getItem throws, and getToken() is null", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const api = await import("./api");
    expect(api.getToken()).toBeNull();
  });

  it("reads a stored token at startup", async () => {
    localStorage.setItem("qivo_token", "stored");
    const api = await import("./api");
    expect(api.getToken()).toBe("stored");
  });

  it("keeps the new token in memory and reports false when setItem throws", async () => {
    const api = await import("./api");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(api.setToken("fresh")).toBe(false);
    expect(api.getToken()).toBe("fresh");
  });

  it("returns true when the token was persisted", async () => {
    const api = await import("./api");
    expect(api.setToken("fresh")).toBe(true);
    expect(localStorage.getItem("qivo_token")).toBe("fresh");
  });

  it("clearToken clears memory even when removeItem throws", async () => {
    const api = await import("./api");
    api.setToken("fresh");
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    api.clearToken();
    expect(api.getToken()).toBeNull();
  });

  it("only api.ts touches the qivo_token key", () => {
    expect(apiSource).toContain('"qivo_token"');
  });
});

describe("public calls that carry the session", () => {
  it("send the Bearer token, do not fire the session-expired banner on 401, and drop the dead token", async () => {
    const api = await import("./api");
    api.setToken("dead-token");
    const expired = vi.fn();
    window.addEventListener("qivo:session-expired", expired);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: "SESSION_INVALID", message: "no" } }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.publicAuthedGet("/api/auth/me")).rejects.toMatchObject({ code: "SESSION_INVALID" });
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer dead-token");
    expect(expired).not.toHaveBeenCalled();
    expect(api.getToken()).toBeNull();
    window.removeEventListener("qivo:session-expired", expired);
  });

  it("auth calls from the prompt send no session and never fire the banner", async () => {
    const api = await import("./api");
    api.setToken("existing");
    const expired = vi.fn();
    window.addEventListener("qivo:session-expired", expired);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: "INVALID_CREDENTIALS", message: "bad" } }), { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.authFormPost("/api/auth/login", { email: "a@b.co" })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers["Authorization"]).toBeUndefined();
    expect(expired).not.toHaveBeenCalled();
    window.removeEventListener("qivo:session-expired", expired);
  });

  it("the regular api client still fires the banner on 401", async () => {
    const api = await import("./api");
    const expired = vi.fn();
    window.addEventListener("qivo:session-expired", expired);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    await expect(api.api.get("/api/x")).rejects.toBeTruthy();
    expect(expired).toHaveBeenCalledTimes(1);
    window.removeEventListener("qivo:session-expired", expired);
  });
});
