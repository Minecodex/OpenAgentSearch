import { useQuery } from "@tanstack/react-query";
import { api, write } from "./api";
import { sitePath, type SiteTask } from "./site-types";
export function useSiteTask(project: string, id: string) {
  return useQuery<SiteTask>({
    queryKey: ["site-task", project, id],
    queryFn: () => api(sitePath(project) + "/site-tasks/" + id),
    enabled: !!id,
    refetchInterval: (query) =>
      ["complete", "error", "expired", "cancelled"].includes(
        query.state.data?.state || "",
      )
        ? false
        : 700,
  });
}
export function cancelSiteTask(project: string, id: string) {
  return api(sitePath(project) + "/site-tasks/" + id, { method: "DELETE" });
}
export function startSiteTask(
  project: string,
  kind: string,
  input: unknown,
): Promise<SiteTask> {
  return write(sitePath(project) + "/site-" + kind, input as any);
}
