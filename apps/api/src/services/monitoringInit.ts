import "../config/loadEnvFile.js";
import { initMonitoring } from "./monitoring.js";
// Side-effect module: imported first in server.ts. No-op without SENTRY_DSN.
await initMonitoring();