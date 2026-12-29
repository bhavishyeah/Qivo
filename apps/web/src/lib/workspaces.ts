import { api } from "./api";

type WorkspacesResponse<W> = { workspaces: W[] };

/**
 * Lists the user's workspaces. Respondent accounts have none until they first
 * open the app, so an empty list triggers the idempotent ensure-personal call
 * once and refetches. Every page that needs a workspace goes through this
 * helper (a source-scan test fails if one calls GET /api/workspaces directly).
 */
export async function listWorkspaces<W = { id: string }>(): Promise<WorkspacesResponse<W>> {
  const first = await api.get<WorkspacesResponse<W>>("/api/workspaces");
  if (first.workspaces.length > 0) return first;
  await api.post("/api/workspaces/ensure-personal");
  return api.get<WorkspacesResponse<W>>("/api/workspaces");
}
