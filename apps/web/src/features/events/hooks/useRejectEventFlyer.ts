import { useMutation, useQueryClient } from "@tanstack/react-query";

import { rejectEventFlyer } from "@/features/events/services/events-api";

export function useRejectEventFlyer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ eventId, reason }: { eventId: string; reason: string | null }) =>
      rejectEventFlyer(eventId, reason),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-pending-flyers"] });
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["my-events"] });
    },
  });
}
