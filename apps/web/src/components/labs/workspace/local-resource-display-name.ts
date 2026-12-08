import { useProjectMemberships } from "../../../hooks/useProjectMemberships";

export function useLocalResourceDisplayName() {
  const workspaceName = useProjectMemberships().workspaceName?.trim();
  const escapedName = workspaceName?.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]+");
  const prefix = escapedName ? new RegExp(`^${escapedName}[\\s:·–—-]+`, "iu") : null;
  return (name: string) => prefix ? name.replace(prefix, "") || name : name;
}
