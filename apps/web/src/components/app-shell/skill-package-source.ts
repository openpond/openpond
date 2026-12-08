import type { SkillSourceScope } from "@openpond/contracts";

export type SkillPackageSourceSelection = {
  name: string;
  description: string;
  scope: SkillSourceScope;
  packagePath: string;
  files: string[];
};

export function skillPackageSourceOwner(selection: SkillPackageSourceSelection): string {
  return JSON.stringify([selection.scope, selection.name, selection.packagePath]);
}
