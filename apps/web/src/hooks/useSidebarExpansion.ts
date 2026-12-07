import { useCallback, useEffect, useState } from "react";

export function useSidebarExpansion({
  selectedProjectId,
}: {
  selectedProjectId: string | null;
}) {
  const [expandedProjectIds, setExpandedProjectIds] = useState<Set<string>>(() => new Set());

  const expandProject = useCallback((projectId: string) => {
    setExpandedProjectIds((current) => {
      if (current.has(projectId)) return current;
      const next = new Set(current);
      next.add(projectId);
      return next;
    });
  }, []);

  useEffect(() => {
    if (selectedProjectId) expandProject(selectedProjectId);
  }, [expandProject, selectedProjectId]);

  return {
    expandedProjectIds,
    expandProject,
    setExpandedProjectIds,
  };
}
