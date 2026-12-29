import { randomBytes } from "node:crypto";

import prisma from "../../db/prisma.js";
import { assertCanCreateWorkspace } from "../entitlements/entitlements.assert.js";
import { lockOwnedWorkspaces } from "../entitlements/entitlements.service.js";

export function createWorkspaceSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  return `${base || "workspace"}-${randomBytes(4).toString("hex")}`;
}

/**
 * Creates the user's personal workspace only when they belong to none. The
 * advisory lock makes two parallel calls create one workspace.
 */
export async function ensurePersonalWorkspace(userId: string, name: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"personal-ws:" + userId}))`;
    const existing = await tx.workspaceMember.count({ where: { userId } });
    if (existing > 0) return { created: false as const };
    const display = name.trim() || "My";
    const workspace = await tx.workspace.create({
      data: {
        name: `${display}'s Workspace`,
        slug: createWorkspaceSlug(display),
        type: "PERSONAL",
        ownerId: userId,
        members: { create: { userId, role: "OWNER" } },
      },
    });
    return {
      created: true as const,
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    };
  });
}

export async function createWorkspace(input: {
  name: string;
  ownerId: string;
}) {
  // The per-user lock makes "count owned workspaces, then create" atomic, so
  // parallel requests cannot all slip under the plan limit.
  return prisma.$transaction(
    async (tx) => {
      await lockOwnedWorkspaces(tx, input.ownerId);
      await assertCanCreateWorkspace(tx, { id: input.ownerId });
      return tx.workspace.create({
        data: {
          name: input.name.trim(),
          slug: createWorkspaceSlug(input.name),
          type: "TEAM",
          ownerId: input.ownerId,
          members: {
            create: {
              userId: input.ownerId,
              role: "OWNER",
            },
          },
        },
        include: {
          members: {
            where: {
              userId: input.ownerId,
            },
            select: {
              role: true,
            },
          },
        },
      });
    },
    { timeout: 10_000, maxWait: 5_000 },
  );
}