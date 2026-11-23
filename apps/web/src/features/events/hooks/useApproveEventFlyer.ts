import { useMutation, useQueryClient } from "@tanstack/react-query";

import { approveEventFlyer } from "@/features/events/services/events-api";

export function useApproveEventFlyer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (eventId: string) => approveEventFlyer(eventId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-pending-flyers"] });
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["my-events"] });
    },
  });
}
