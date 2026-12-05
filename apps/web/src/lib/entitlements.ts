/**
 * Entitlement types and hooks.
 * Fetches GET /api/me/entitlements, cached per workspace.
 * The response shape mirrors the API's EntitlementsResponse exactly
 * (entitlements.service.ts): features is a record of decisions.
 */
import { useState, useEffect, useCallback } from "react";
import { api, ApiRequestError } from "./api";

export type EntitlementPlan = "FREE" | "PASS" | "ORGANISATION";

/** A per-feature decision: allowed, or denied with a friendly message. */
export type FeatureDecision =
  | { allowed: true }
  | { allowed: false; code: string; message: string; requiredPlan: string | null };

export type FeatureKey =
  | "createWorkspace"
  | "createForm"
  | "publishForm"
  | "manualUpi"
  | "razorpay"
  | "webhooks"
  | "inviteMember";

export interface EntitlementData {
  plan: EntitlementPlan;
  planName: string;
  accountPlan: "FREE" | "PASS";
  isPlatformAdmin: boolean;
  bypass: boolean;
  workspace: { id: string; name: string; kind: "PERSONAL" | "ORGANISATION" } | null;
  organisation: { id: string; name: string; status: string; verified: boolean } | null;
  billing: {
    state: string;
    paidUntil: string | null;
    graceEndsAt: string | null;
    daysUntilDue: number | null;
  } | null;
  limits: { ownedWorkspaces: number | null; activeForms: number | null };
  usage: { ownedWorkspaces: number; activeForms: number };
  features: Partial<Record<FeatureKey, FeatureDecision>>;
}

type CacheEntry = {
  data: EntitlementData;
  fetchedAt: number;
};

const CACHE_TTL_MS = 60_000; // 1 minute
const cache = new Map<string, CacheEntry>();

function cacheKey(workspaceId?: string) {
  return workspaceId ?? "__none__";
}

function readCache(workspaceId?: string): EntitlementData | null {
  const cached = cache.get(cacheKey(workspaceId));
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.data;
  return null;
}

/** True when the decision is missing or explicitly allowed. */
export function featureAllowed(
  decision: FeatureDecision | undefined,
): boolean {
  return decision?.allowed !== false;
}

/** The friendly deny message, or null when allowed. */
export function featureMessage(
  decision: FeatureDecision | undefined,
): string | null {
  return decision && decision.allowed === false ? decision.message : null;
}

/** How many days remain until `dateStr`, rounded down. */
export function daysLeftLabel(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  const ms = new Date(dateStr).getTime() - Date.now();
  if (ms <= 0) return "past due";
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "1 day";
  return `${days} days`;
}

/**
 * Fetch the caller's entitlements for a workspace (or the account level when
 * no workspaceId is given). Pass `enabled: false` to wait until the workspace
 * id is known — the hook then skips the request instead of guessing.
 */
export function useEntitlements(
  workspaceId?: string,
  options?: { enabled?: boolean },
) {
  const enabled = options?.enabled ?? true;
  const key = cacheKey(workspaceId);
  // Keyed state so a workspace switch (a prop change) reseeds from the cache
  // during render — the React "adjust state when a prop changes" pattern.
  const [state, setState] = useState<{ key: string; data: EntitlementData | null }>(() => ({
    key,
    data: readCache(workspaceId),
  }));
  if (state.key !== key) {
    setState({ key, data: readCache(workspaceId) });
  }
  const data = state.key === key ? state.data : readCache(workspaceId);
  const [loading, setLoading] = useState(data === null);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = workspaceId
        ? `/api/me/entitlements?workspaceId=${encodeURIComponent(workspaceId)}`
        : "/api/me/entitlements";
      const result = await api.get<EntitlementData>(url);
      cache.set(cacheKey(workspaceId), { data: result, fetchedAt: Date.now() });
      setState({ key: cacheKey(workspaceId), data: result });
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setError(err.message);
      } else {
        setError("Could not load plan details.");
      }
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    if (!enabled) return;
    if (data !== null) return; // fresh cache hit, no request needed
    // Kick the fetch off in a task so no setState runs synchronously here.
    const t = setTimeout(() => void refetch(), 0);
    return () => clearTimeout(t);
  }, [workspaceId, refetch, enabled, data]);

  return { data, loading, error, refetch };
}

/** Invalidate the cache for a workspace (call after plan-changing actions). */
export function invalidateEntitlementCache(workspaceId?: string) {
  cache.delete(cacheKey(workspaceId));
}
