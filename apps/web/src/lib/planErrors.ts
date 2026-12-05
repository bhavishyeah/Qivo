/**
 * Maps API error codes related to plan limits into user-friendly messages.
 * Never exposes raw codes to the UI.
 */
import type { ApiRequestError } from "./api";

export interface PlanErrorInfo {
  title: string;
  message: string;
  showPlansLink: boolean;
}

export function planErrorFrom(err: ApiRequestError): PlanErrorInfo | null {
  switch (err.code) {
    case "PLAN_LIMIT_REACHED":
      return {
        title: "Limit reached",
        message: err.message || "You've reached the limit for your plan.",
        showPlansLink: true,
      };
    case "FEATURE_NOT_IN_PLAN":
      return {
        title: "Feature not available",
        message: err.message || "This feature needs Qivo Pass or an institution account.",
        showPlansLink: true,
      };
    case "ORG_LAPSED":
      return {
        title: "Plan lapsed",
        message: "Your institution plan has lapsed. Please contact the Qivo team to renew.",
        showPlansLink: false,
      };
    case "ORG_SUSPENDED":
      return {
        title: "Account suspended",
        message: "Your institution account is suspended. Please contact us for help.",
        showPlansLink: false,
      };
    default:
      return null;
  }
}
