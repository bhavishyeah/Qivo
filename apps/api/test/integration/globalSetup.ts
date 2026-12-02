import {
  assertSafeTestDatabaseUrl,
  dropDatabase,
  provisionDatabase,
  type TestDatabase,
} from "./harness.js";

let db: TestDatabase | undefined;

export async function setup() {
  // Fails here, before any connection, for a missing or hosted URL.
  assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL);
  db = await provisionDatabase(process.env.TEST_DATABASE_URL);
  // Worker forks inherit these. Optional integrations are blanked so no test can
  // reach email, Cloudinary, Razorpay, Turnstile or Sentry from a developer's .env.
  Object.assign(process.env, {
    DATABASE_URL: db.url,
    DIRECT_URL: db.url,
    NODE_ENV: "test",
    WEB_URL: "http://localhost:5173",
    RESEND_API_KEY: "",
    CLOUDINARY_CLOUD_NAME: "",
    CLOUDINARY_API_KEY: "",
    CLOUDINARY_API_SECRET: "",
    RAZORPAY_KEY_ID: "",
    RAZORPAY_KEY_SECRET: "",
    RAZORPAY_WEBHOOK_SECRET: "",
    TURNSTILE_SECRET_KEY: "",
    SENTRY_DSN: "",
    PAYMENTS_ALLOWED_OWNER_EMAILS: "",
    PLATFORM_ADMIN_EMAILS: "admin@it.test,orgadmin@it.test",
    TRUST_PROXY_HOPS: "1",
    REPORT_IP_SECRET: "integration-secret",
  });
}

export async function teardown() {
  if (db) await dropDatabase(db);
}
