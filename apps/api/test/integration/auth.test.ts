import request from "supertest";
import { describe, expect, it } from "vitest";
import { ORIGIN, PASSWORD, as, getApp, getPrisma, signupUser, uniqueEmail } from "./helpers.js";

describe("auth, bearer and origin checks", () => {
  it("signs up, stores a hashed session, and logs in again", async () => {
    const app = await getApp();
    const email = uniqueEmail("auth");
    const signup = await request(app)
      .post("/api/auth/signup")
      .set("Origin", ORIGIN)
      .send({ name: "Asha", email, password: PASSWORD });
    expect(signup.status).toBe(201);
    expect(signup.body.data.token).toEqual(expect.any(String));
    expect(signup.body.data.user).not.toHaveProperty("passwordHash");

    const prisma = await getPrisma();
    const sessions = await prisma.session.findMany({ where: { userId: signup.body.data.user.id } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.tokenHash).not.toBe(signup.body.data.token);

    const dup = await request(app)
      .post("/api/auth/signup")
      .set("Origin", ORIGIN)
      .send({ name: "Asha", email, password: PASSWORD });
    expect(dup.status).toBeGreaterThanOrEqual(400);

    const bad = await request(app)
      .post("/api/auth/login")
      .set("Origin", ORIGIN)
      .send({ email, password: "wrong-password-1" });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.status).toBeLessThan(500);

    const login = await request(app)
      .post("/api/auth/login")
      .set("Origin", ORIGIN)
      .send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.token).toEqual(expect.any(String));
  });

  it("accepts a Bearer token and rejects missing or bogus ones", async () => {
    const app = await getApp();
    const user = await signupUser();
    const me = await (await as(user)).get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(user.email);

    const none = await request(app).get("/api/auth/me");
    expect(none.status).toBe(401);
    const bogus = await request(app).get("/api/auth/me").set("Authorization", "Bearer not-a-real-token");
    expect(bogus.status).toBe(401);
  });

  it("invalidates the token on logout", async () => {
    const user = await signupUser();
    const api = await as(user);
    expect((await api.post("/api/auth/logout")).status).toBe(200);
    expect((await api.get("/api/auth/me")).status).toBe(401);
  });

  it("enforces Origin on state-changing requests that are not Bearer-authenticated", async () => {
    const app = await getApp();
    const body = { name: "Eve", email: uniqueEmail("csrf"), password: PASSWORD };
    const noOrigin = await request(app).post("/api/auth/signup").send(body);
    expect(noOrigin.status).toBe(403);
    expect(noOrigin.body.error.code).toBe("CSRF_REJECTED");
    const evil = await request(app).post("/api/auth/signup").set("Origin", "https://evil.example").send(body);
    expect(evil.status).toBe(403);
    const ok = await request(app).post("/api/auth/signup").set("Origin", ORIGIN).send(body);
    expect(ok.status).toBe(201);
  });
});
