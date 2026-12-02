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