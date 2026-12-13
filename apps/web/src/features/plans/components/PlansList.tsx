"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { PlanCard } from "@/features/plans/components/PlanCard";
import { usePlans } from "@/features/plans/hooks/usePlans";

export function PlansList() {
  const { data: plans, isLoading, isError } = usePlans();

  if (isLoading) {
    return (
      <div data-testid="plans-loading" className="flex flex-col gap-3">
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (isError) {
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        No pudimos cargar los planes. Intentá de nuevo más tarde.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {plans?.map((plan) => <PlanCard key={plan.id} plan={plan} />)}
    </div>
  );
}
