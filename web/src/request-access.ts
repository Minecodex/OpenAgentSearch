import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";

const key = (requestId: string) => ["request-access-denial", requestId] as const;

export function isRequestAccessDenied(error: unknown): error is ApiError {
  return error instanceof ApiError &&
    (error.code === "SITE_ACCESS_REVOKED" || error.status === 401 || error.status === 403);
}

export const retryRequestRead = (count: number, error: unknown) =>
  count < 1 && !isRequestAccessDenied(error);

export function useRequestDenial(requestId: string) {
  return useQuery<ApiError>({ queryKey: key(requestId), queryFn: skipToken }).data;
}

export function useRequestRead(requestId: string) {
  const guard = useRequestAccessGuard(requestId);
  return <T,>(suffix = "") => guard(
    () => api<T>(`/admin/v1/requests/${requestId}${suffix}`, { cache: "no-store" }),
    !!suffix,
  );
}

export function useRequestAccessGuard(requestId: string) {
  const client = useQueryClient();
  return async <T,>(read: () => Promise<T>, related = false) => {
    try {
      return await read();
    } catch (error) {
      if (isRequestAccessDenied(error)) {
        client.setQueryData(key(requestId), error);
      } else if (related && error instanceof ApiError && error.status === 404) {
        // Recheck after the 404. An in-flight detail response may predate expiry.
        void client.invalidateQueries({ queryKey: ["request", requestId], exact: true });
      }
      throw error;
    }
  };
}
