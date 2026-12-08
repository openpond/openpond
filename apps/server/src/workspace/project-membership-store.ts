import { randomUUID } from "node:crypto";
import {
  LocalProjectSchema,
  ProjectMembershipSchema,
  projectResourceIdentity,
  type LocalProject,
  type ProjectCheckoutAssociation,
  type ProjectMembershipResource,
  type DesktopTrainingProjectFolder,
} from "@openpond/contracts";
import { getLocalRecord, listLocalRecords, withLocalDatabase } from "@openpond/persistence";
import type { DatabaseSync } from "node:sqlite";

export class ProjectMembershipError extends Error {
  readonly code = "project_membership_unavailable";
  constructor(readonly status: number, message: string) { super(message); }
}

export type StoredCheckout = ProjectCheckoutAssociation & {
  cloudProjectCreatedAt: string;
  localProjectCreatedAt: string;
  checkoutId: string;
};

type CheckoutRow = {
  cloud_project_key: string;
  local_project_key: string;
  cloud_project_created_at: string;
  local_project_created_at: string;
  checkout_id: string;
};

export function projectId(projectKey: string) {
  return projectKey.slice(projectKey.indexOf(":") + 1);
}

type TrainingFolder = Omit<DesktopTrainingProjectFolder, "source"> & {
  projectCreatedAt: string;
  localProjectCreatedAt: string;
};

function transaction<T>(db: DatabaseSync, action: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function readLocalProject(db: DatabaseSync, projectKey: string) {
  const row = db.prepare("SELECT payload FROM saved_local_projects WHERE id = ?")
    .get(projectId(projectKey)) as { payload: string } | undefined;
  return row ? LocalProjectSchema.parse(JSON.parse(row.payload)) : null;
}

export function createProjectMembershipStore(home: string) {
  return {
    localProject(projectKey: string) {
      const row = getLocalRecord<LocalProject>(home, "saved_local_projects", projectId(projectKey));
      return row ? LocalProjectSchema.parse(row.value) : null;
    },

    localProjects() {
      return new Map(Object.values(listLocalRecords<LocalProject>(home, "saved_local_projects")).map(({ value }) => {
        const project = LocalProjectSchema.parse(value);
        return [`local:${project.id}`, project];
      }));
    },

    listPrivate(ownerKey: string) {
      return withLocalDatabase(home, db => (
        db.prepare("SELECT project_key, payload FROM desktop_project_memberships WHERE owner_key = ? ORDER BY project_key, resource_key")
          .all(ownerKey) as { project_key: string; payload: string }[]
      ).map(row => ProjectMembershipSchema.parse({
        projectKey: row.project_key, resource: JSON.parse(row.payload),
      })));
    },

    trainingFolders(ownerKey: string): TrainingFolder[] {
      return withLocalDatabase(home, db => db.prepare(`
        SELECT project_key AS projectKey, local_project_key AS localProjectKey,
          project_created_at AS projectCreatedAt, local_project_created_at AS localProjectCreatedAt
        FROM desktop_training_project_folders WHERE owner_key = ? ORDER BY local_project_key`).all(ownerKey) as TrainingFolder[]);
    },

    associateTrainingFolder(ownerKey: string, folder: TrainingFolder) {
      return withLocalDatabase(home, db => transaction(db, () => {
        if (readLocalProject(db, folder.localProjectKey)?.createdAt !== folder.localProjectCreatedAt) {
          throw new ProjectMembershipError(404, "The local folder is unavailable.");
        }
        const result = db.prepare(`
          INSERT INTO desktop_training_project_folders
            (owner_key, project_key, local_project_key, project_created_at, local_project_created_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(owner_key, local_project_key) DO UPDATE SET
            project_key = excluded.project_key, project_created_at = excluded.project_created_at,
            local_project_created_at = excluded.local_project_created_at
          WHERE local_project_created_at != excluded.local_project_created_at OR
            (project_key = excluded.project_key AND project_created_at = excluded.project_created_at)
        `).run(ownerKey, folder.projectKey, folder.localProjectKey, folder.projectCreatedAt, folder.localProjectCreatedAt);
        if (!result.changes) throw new ProjectMembershipError(409, "Detach the folder from its current project first.");
      }));
    },

    detachTrainingFolder(ownerKey: string, folder: Pick<TrainingFolder, "projectKey" | "localProjectKey">,
      expected?: Pick<TrainingFolder, "projectCreatedAt" | "localProjectCreatedAt">) {
      return withLocalDatabase(home, db => db.prepare(`
        DELETE FROM desktop_training_project_folders
        WHERE owner_key = ? AND project_key = ? AND local_project_key = ?
          AND (? IS NULL OR project_created_at = ?) AND (? IS NULL OR local_project_created_at = ?)
      `).run(ownerKey, folder.projectKey, folder.localProjectKey,
        expected?.projectCreatedAt ?? null, expected?.projectCreatedAt ?? null,
        expected?.localProjectCreatedAt ?? null, expected?.localProjectCreatedAt ?? null).changes);
    },

    writePrivate(
      ownerKey: string,
      projectKey: string,
      resource: ProjectMembershipResource,
      action: "link" | "unlink",
      origin?: { draftId: string; projectCreatedAt: string | null },
    ) {
      const key = projectResourceIdentity(resource);
      return withLocalDatabase(home, db => {
        if (action === "unlink") {
          return db.prepare("DELETE FROM desktop_project_memberships WHERE owner_key = ? AND project_key = ? AND resource_key = ?")
            .run(ownerKey, projectKey, key).changes;
        }
        return transaction(db, () => {
          if (projectKey.startsWith("local:")) {
            const project = readLocalProject(db, projectKey);
            if (!project || origin && project.createdAt !== origin.projectCreatedAt) {
              throw new ProjectMembershipError(404, "The local project is unavailable.");
            }
          }
          const fresh = !origin || db.prepare(`INSERT INTO desktop_project_membership_operations
            (owner_key, project_key, resource_key, draft_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`)
            .run(ownerKey, projectKey, key, origin.draftId).changes;
          return fresh ? db.prepare(`INSERT INTO desktop_project_memberships
            (owner_key, project_key, resource_key, payload) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`)
            .run(ownerKey, projectKey, key, JSON.stringify(resource)).changes : 0;
        });
      });
    },

    listCheckouts(ownerKey: string): StoredCheckout[] {
      return withLocalDatabase(home, db => (
        db.prepare(`SELECT cloud_project_key, local_project_key, cloud_project_created_at, local_project_created_at, checkout_id
          FROM desktop_project_checkouts WHERE owner_key = ? ORDER BY cloud_project_key`)
          .all(ownerKey) as CheckoutRow[]
      ).map(row => ({
        cloudProjectKey: row.cloud_project_key,
        localProjectKey: row.local_project_key,
        cloudProjectCreatedAt: row.cloud_project_created_at,
        localProjectCreatedAt: row.local_project_created_at,
        checkoutId: row.checkout_id,
      })));
    },

    associate(ownerKey: string, input: Omit<StoredCheckout, "checkoutId">, stale: string[]) {
      return withLocalDatabase(home, db => transaction(db, () => {
        if (readLocalProject(db, input.localProjectKey)?.createdAt !== input.localProjectCreatedAt) {
          throw new ProjectMembershipError(404, "The local project is unavailable.");
        }
        for (const checkoutId of stale) {
          db.prepare("DELETE FROM desktop_project_checkouts WHERE owner_key = ? AND checkout_id = ?").run(ownerKey, checkoutId);
        }
        return db.prepare(`INSERT INTO desktop_project_checkouts
          (owner_key, cloud_project_key, local_project_key, cloud_project_created_at, local_project_created_at, checkout_id)
          VALUES (?, ?, ?, ?, ?, ?)`).run(ownerKey, input.cloudProjectKey, input.localProjectKey,
          input.cloudProjectCreatedAt, input.localProjectCreatedAt, randomUUID()).changes;
      }));
    },

    detach(ownerKey: string, checkout: ProjectCheckoutAssociation) {
      return withLocalDatabase(home, db => db.prepare(`DELETE FROM desktop_project_checkouts
        WHERE owner_key = ? AND cloud_project_key = ? AND local_project_key = ?`)
        .run(ownerKey, checkout.cloudProjectKey, checkout.localProjectKey).changes);
    },
  };
}
