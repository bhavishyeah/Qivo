import "./services/monitoringInit.js";
import { config } from "dotenv";
import { resolve } from "node:path";
import { existsSync } from "node:fs";

// Only load .env file in development (Railway injects env vars directly)
if (!process.env.DATABASE_URL) {
  const envPath = existsSync(resolve(process.cwd(), ".env"))
    ? resolve(process.cwd(), ".env")
    : resolve(process.cwd(), "../../.env");

  if (existsSync(envPath)) {
    config({ path: envPath });
  }
}

import app from "./app.js";
import { publishDueForms, closeDueForms, sendResponseDigests, deleteExpiredDrafts } from "./modules/forms/form.service.js";
import { deliverDueWebhooks } from "./services/webhookDelivery.js";
import { throttledBillingNoticeSweep } from "./modules/entitlements/billingNotice.service.js";
import { throttledWeeklyAdminDigest } from "./modules/admin/adminDigest.service.js";

const port = Number(process.env.PORT ?? 3000);

console.log(`Starting Qivo API... (PORT=${process.env.PORT ?? "unset, using 3000"})`);

// Bind to 0.0.0.0 so Railway's proxy can reach the container (localhost-only
// binds are unreachable from outside the container).
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Qivo API running on 0.0.0.0:${port}`);
});

// Scheduled publishing: promote forms whose scheduledPublishAt has passed.
// Runs on a timer instead of lazily on the public GET (which would mutate state
// on an unauthenticated read). Fire-and-forget; errors are logged, never fatal.
const PUBLISH_SWEEP_MS = 60_000;
async function runPublishSweep() {
  try {
    const count = await publishDueForms();
    if (count > 0) console.log(`[scheduler] published ${count} scheduled form(s)`);
    const closed = await closeDueForms();
    if (closed > 0) console.log(`[scheduler] closed ${closed} scheduled form(s)`);
    const digests = await sendResponseDigests();
    if (digests > 0) console.log(`[scheduler] sent ${digests} response digest(s)`);
    const delivered = await deliverDueWebhooks();
    if (delivered > 0) console.log(`[scheduler] delivered/retried ${delivered} webhook(s)`);
    const prunedDrafts = await deleteExpiredDrafts();
    if (prunedDrafts > 0) console.log(`[scheduler] pruned ${prunedDrafts} expired draft(s)`);
    try {
      const notices = await throttledBillingNoticeSweep();
      if (notices > 0) console.log(`[scheduler] sent ${notices} billing notice(s)`);
    } catch (noticeErr) {
      console.error("[scheduler] billing notice sweep failed:", noticeErr);
    }
    try {
      const digests = await throttledWeeklyAdminDigest();
      if (digests > 0) console.log(`[scheduler] sent ${digests} admin billing digest(s)`);
    } catch (digestErr) {
      console.error("[scheduler] admin digest failed:", digestErr);
    }
  } catch (err) {
    console.error("[scheduler] publish/close sweep failed:", err);
  }
}
const publishTimer = setInterval(() => void runPublishSweep(), PUBLISH_SWEEP_MS);
// Don't let the timer keep the event loop alive on shutdown.
publishTimer.unref();
// Run once shortly after boot so a just-due form doesn't wait a full interval.
setTimeout(() => void runPublishSweep(), 5_000).unref();

server.on("error", (err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

// Surface anything that would otherwise kill the process silently.
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
  process.exit(1);
});
