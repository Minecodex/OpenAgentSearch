import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, write } from "./api";

type SiteSettings = { version: number; model_endpoint_id: string | null };

export function useSiteAnalysisModel(enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery<SiteSettings>({
    queryKey: ["site-settings"],
    queryFn: () => api("/admin/v1/site-settings"),
    enabled,
  });
  const mutation = useMutation({
    mutationFn: (model: string | null): Promise<SiteSettings> => write("/admin/v1/site-settings", {
      expected_version: query.data!.version,
      model_endpoint_id: model,
    }, "PUT"),
    onSuccess: saved => client.setQueryData(["site-settings"], saved),
    // A concurrent successful test or administrator may have changed the default.
    onError: () => { void query.refetch(); },
  });
  return {
    model: query.data?.model_endpoint_id,
    ready: !!query.data && !query.isFetching,
    busy: mutation.isPending,
    error: mutation.error || query.error,
    set: (model: string | null) => mutation.mutate(model),
  };
}
