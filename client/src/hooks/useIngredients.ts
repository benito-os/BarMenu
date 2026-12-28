import { useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/apiError";
import { nextOnHand } from "@/lib/stock";
import { isAvailabilityQuery } from "@/lib/availability";
import type { Ingredient } from "@shared/validation";

const INGREDIENTS_KEY = ["/api/ingredients"];

// Drink availability (missingIngredients / makeable) depends on stock.
const invalidateDrinkAvailability = () =>
  queryClient.invalidateQueries({
    predicate: (query) => isAvailabilityQuery(query.queryKey),
  });

export function useIngredients() {
  const { toast } = useToast();

  const { data: ingredients, isLoading: ingredientsLoading } = useQuery<Ingredient[]>({
    queryKey: ["/api/ingredients"],
  });

  const createIngredientMutation = useMutation({
    mutationFn: async (data: Omit<Ingredient, "id" | "createdAt">) => {
      return apiRequest("POST", "/api/ingredients", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ingredients"] });
      invalidateDrinkAvailability();
      toast({
        title: "Ingredient Created",
        description: "Ingredient has been added to inventory",
      });
    },
    onError: (error: unknown) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to create ingredient"),
        variant: "destructive",
      });
    },
  });

  const updateIngredientMutation = useMutation({
    mutationFn: async ({ id, ...data }: Partial<Ingredient> & { id: string }) => {
      return apiRequest("PATCH", `/api/ingredients/${id}`, data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ingredients"] });
      invalidateDrinkAvailability();
      toast({
        title: "Ingredient Updated",
        description: "Inventory has been updated",
      });
    },
    onError: (error: unknown) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to update ingredient"),
        variant: "destructive",
      });
    },
  });

  // --- Stock stepper (+/-) ---------------------------------------------------
  // Taps are optimistic and based on the freshest known value, not on the
  // rendered row (which lags behind while a refetch is in flight).
  //   pending: per ingredient, the latest value we have sent or queued, and how
  //            many stock requests are still unsettled.
  //   chains:  per ingredient, the tail of its request queue. PATCHes carry
  //            absolute values, so they are sent one at a time in tap order;
  //            otherwise a late response could leave the server on an older
  //            number than the screen shows.
  // The list is refetched only when every stock request has settled, so an
  // early refetch cannot overwrite later optimistic values. On failure we do
  // not restore a snapshot (it could drop other taps still in flight); the
  // final refetch shows the true server value, and each failure toasts once.
  const pendingStock = useRef(new Map<string, { value: number; count: number }>());
  const stockChains = useRef(new Map<string, Promise<unknown>>());

  const stockMutation = useMutation({
    mutationKey: ["ingredients", "stock"],
    mutationFn: async ({ id, onHand }: { id: string; onHand: number }) => {
      const previous = stockChains.current.get(id) ?? Promise.resolve();
      const run = previous.catch(() => undefined).then(() =>
        apiRequest("PATCH", `/api/ingredients/${id}`, { onHand }),
      );
      stockChains.current.set(id, run);
      return run;
    },
    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: INGREDIENTS_KEY });
      // Write the newest queued value, so out-of-order resolution of the
      // awaits above cannot leave an older tap on screen.
      const latest = pendingStock.current.get(id)?.value;
      if (latest === undefined) return;
      queryClient.setQueryData<Ingredient[]>(INGREDIENTS_KEY, (old) =>
        old?.map((item) => (item.id === id ? { ...item, onHand: latest } : item)),
      );
    },
    onError: (error: unknown) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to update ingredient"),
        variant: "destructive",
      });
    },
    onSettled: (_data, _error, { id }) => {
      const entry = pendingStock.current.get(id);
      if (entry) {
        entry.count -= 1;
        if (entry.count <= 0) {
          pendingStock.current.delete(id);
          stockChains.current.delete(id);
        }
      }
      if (pendingStock.current.size === 0) {
        queryClient.invalidateQueries({ queryKey: INGREDIENTS_KEY });
        invalidateDrinkAvailability();
      }
    },
  });

  const adjustStock = (id: string, delta: number) => {
    const entry = pendingStock.current.get(id);
    const cached = queryClient
      .getQueryData<Ingredient[]>(INGREDIENTS_KEY)
      ?.find((item) => item.id === id);
    if (!entry && !cached) return;
    const next = nextOnHand(entry ? entry.value : cached!.onHand, delta);
    pendingStock.current.set(id, { value: next, count: (entry?.count ?? 0) + 1 });
    stockMutation.mutate({ id, onHand: next });
  };

  const deleteIngredientMutation = useMutation({
    mutationFn: async (id: string) => {
      return apiRequest("DELETE", `/api/ingredients/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/ingredients"] });
      invalidateDrinkAvailability();
      toast({
        title: "Ingredient Deleted",
        description: "Ingredient has been removed from inventory",
      });
    },
    onError: (error: unknown) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to delete ingredient"),
        variant: "destructive",
      });
    },
  });

  return {
    ingredients: ingredients || [],
    ingredientsLoading,
    createIngredient: createIngredientMutation.mutate,
    createIngredientPending: createIngredientMutation.isPending,
    updateIngredient: updateIngredientMutation.mutate,
    updateIngredientPending: updateIngredientMutation.isPending,
    adjustStock,
    deleteIngredient: deleteIngredientMutation.mutate,
    deleteIngredientPending: deleteIngredientMutation.isPending,
  };
}
