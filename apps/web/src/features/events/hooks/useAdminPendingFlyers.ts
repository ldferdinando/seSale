import { useQuery } from "@tanstack/react-query";

import { fetchAdminPendingFlyers } from "@/features/events/services/events-api";

export function useAdminPendingFlyers() {
  return useQuery({
    queryKey: ["admin-pending-flyers"],
    queryFn: fetchAdminPendingFlyers,
  });
}
