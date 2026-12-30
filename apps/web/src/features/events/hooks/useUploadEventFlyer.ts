import { useMutation, useQueryClient } from "@tanstack/react-query";

import { uploadEventFlyer } from "@/features/events/services/events-api";

export function useUploadEventFlyer() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ eventId, file }: { eventId: string; file: File }) => uploadEventFlyer(eventId, file),
    onSuccess: (_result, { eventId }) => {
      // "Mis eventos" muestra el estado de moderación; si sube un admin, el
      // flyer ya es público.
      queryClient.invalidateQueries({ queryKey: ["my-events"] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      queryClient.invalidateQueries({ queryKey: ["event", eventId] });
    },
  });
}
