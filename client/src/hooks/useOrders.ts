import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { OrderWithDrink } from "@shared/validation";

export function useOrders(enabled = true) {
  const { toast } = useToast();

  const { data: queue, isLoading: queueLoading, isSuccess: queueFetched } = useQuery<OrderWithDrink[]>({
    queryKey: ["/api/orders/queue"],
    refetchInterval: 5000,
    // Keep polling when the tab is hidden: the bartender relies on the chime
    // and the tab-title badge while the tab is in the background.
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    enabled,
  });

  const inProgressMutation = useMutation({
    mutationFn: async (orderId: string) => {
      return apiRequest("PATCH", `/api/orders/${orderId}`, { status: "in_progress" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/orders/queue"] });
      toast({
        title: "Order Updated",
        description: "Drink is now being prepared",
      });
    },
  });

  const serveMutation = useMutation({
    mutationFn: async (orderId: string) => {
      return apiRequest("PATCH", `/api/orders/${orderId}`, { status: "served" });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/orders/queue"] });
      queryClient.invalidateQueries({ queryKey: ["/api/analytics"] });
      toast({
        title: "Order Completed",
        description: "Drink marked as served",
      });
    },
  });

  const batchUpdateMutation = useMutation({
    mutationFn: async ({ orderIds, status }: { orderIds: string[]; status: string }) => {
      const response = await apiRequest("POST", "/api/orders/batch", { orderIds, status });
      return (await response.json()) as { updated: number; skipped?: number };
    },
    onSuccess: (result, variables) => {
      queryClient.invalidateQueries({ queryKey: ["/api/orders/queue"] });
      if (variables.status === "served") {
        queryClient.invalidateQueries({ queryKey: ["/api/analytics"] });
      }
      toast({
        title: "Orders Updated",
        // The server's count, not the number selected: an order that was
        // cancelled or served in the meantime is skipped, not overwritten.
        description:
          `${result.updated} orders marked as ${variables.status === "in_progress" ? "in progress" : "served"}` +
          (result.skipped ? `. ${result.skipped} had already changed and were left as they are` : ""),
      });
    },
  });

  const editDetailsMutation = useMutation({
    mutationFn: async ({
      orderId,
      data,
    }: {
      orderId: string;
      data: { guestName?: string | null; comments?: string | null; asMocktail?: boolean };
    }) => {
      const response = await apiRequest(
        "PATCH",
        `/api/orders/${orderId}/details`,
        data,
      );
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/orders/queue"] });
      toast({
        title: "Order Updated",
        description: "Guest details saved",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update order",
        variant: "destructive",
      });
    },
  });

  const clearServedMutation = useMutation({
    mutationFn: async () => {
      return apiRequest("DELETE", "/api/orders/served");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/orders/queue"] });
      toast({
        title: "Queue Cleared",
        description: "All served orders have been removed",
      });
    },
  });

  return {
    queue: queue || [],
    queueLoading,
    queueFetched,
    markInProgress: inProgressMutation.mutate,
    markServed: serveMutation.mutate,
    inProgressPending: inProgressMutation.isPending,
    servedPending: serveMutation.isPending,
    batchUpdate: batchUpdateMutation.mutate,
    batchUpdatePending: batchUpdateMutation.isPending,
    clearServed: clearServedMutation.mutate,
    clearServedPending: clearServedMutation.isPending,
    editDetails: editDetailsMutation.mutate,
    editDetailsPending: editDetailsMutation.isPending,
  };
}
