import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/apiError";
import { applyDrinkOrder } from "@/lib/drinkOrder";
import type { DrinkAvailability, InsertDrink } from "@shared/validation";

export function useDrinks(menuId?: string, enabled = true) {
  const { toast } = useToast();

  const { data: allDrinks, isLoading: allDrinksLoading } = useQuery<DrinkAvailability[]>({
    queryKey: ["/api/drinks/all", menuId],
    queryFn: async () => {
      if (!menuId) return [];
      const response = await apiRequest("GET", `/api/drinks/all?menuId=${menuId}`);
      if (!response.ok) throw new Error("Failed to fetch drinks");
      return response.json();
    },
    enabled: enabled && !!menuId,
  });

  const createDrinkMutation = useMutation({
    mutationFn: async (drinkData: any) => {
      const payload = {
        ...drinkData,
        sortOrder: Number(drinkData.sortOrder) || 0,
      };
      return apiRequest("POST", "/api/drinks", payload);
    },
    onSuccess: (_data, variables) => {
      const mId = variables.menuId || menuId;
      if (mId) {
        queryClient.invalidateQueries({ queryKey: ["/api/drinks/all", mId] });
      } else {
        // Invalidate all drinks queries across all menus when menuId is not specified
        queryClient.invalidateQueries({ 
          predicate: (query) => query.queryKey[0] === "/api/drinks/all"
        });
      }
      toast({
        title: "Drink Created",
        description: "New drink has been added to the menu",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to create drink"),
        variant: "destructive",
      });
    },
  });

  const updateDrinkMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<InsertDrink> }) => {
      return apiRequest("PATCH", `/api/drinks/${id}`, data);
    },
    onSuccess: () => {
      // Every menu's list: a moved drink must also leave its old menu.
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === "/api/drinks/all",
      });
      toast({
        title: "Drink Updated",
        description: "Drink has been updated successfully",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to update drink"),
        variant: "destructive",
      });
    },
  });

  const reorderDrinksMutation = useMutation({
    mutationKey: ["drinks", "reorder"],
    // Saves go one at a time, in the order the drinks were dropped.
    scope: { id: "drinks-reorder" },
    mutationFn: async (drinks: Array<{ id: string; sortOrder: number }>) => {
      return await apiRequest("PATCH", "/api/drinks/reorder", { drinks });
    },
    onMutate: async (updates) => {
      const filters = { queryKey: ["/api/drinks/all"] };
      await queryClient.cancelQueries(filters);
      const snapshot = queryClient.getQueriesData<DrinkAvailability[]>(filters);
      queryClient.setQueriesData<DrinkAvailability[]>(filters, (old) =>
        old ? applyDrinkOrder(old, updates) : old,
      );
      return { snapshot };
    },
    onSuccess: () => {
      toast({
        title: "Drinks reordered",
        description: "Drink order has been updated successfully",
      });
    },
    onError: (error: any, _updates, context) => {
      context?.snapshot.forEach(([queryKey, data]) => {
        queryClient.setQueryData(queryKey, data);
      });
      toast({
        title: "Error",
        description: `Failed to reorder drinks: ${apiErrorMessage(error, "")}`,
        variant: "destructive",
      });
    },
    onSettled: () => {
      // A refetch while a later drop is still saving would undo it on screen.
      if (queryClient.isMutating({ mutationKey: ["drinks", "reorder"] }) === 1) {
        queryClient.invalidateQueries({ queryKey: ["/api/drinks/all"] });
      }
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (drinkIds: string[]) => {
      return await apiRequest("DELETE", "/api/drinks/bulk", { drinkIds });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/drinks/all", menuId] });
      queryClient.invalidateQueries({ queryKey: ["/api/analytics"] });
      toast({
        title: "Drinks deleted",
        description: "Selected drinks have been deleted successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to delete drinks",
        variant: "destructive",
      });
    },
  });

  const duplicateDrinkMutation = useMutation({
    mutationFn: async (drinkId: string) => {
      const response = await apiRequest("POST", `/api/drinks/${drinkId}/duplicate`);
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === "/api/drinks/all",
      });
      toast({
        title: "Drink duplicated",
        description: "Copy added at the end of the section",
      });
    },
    onError: (error: any) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to duplicate drink"),
        variant: "destructive",
      });
    },
  });

  const bulkUpdateMutation = useMutation({
    mutationFn: async ({ drinkIds, isActive }: { drinkIds: string[]; isActive: boolean }) => {
      return await apiRequest("PATCH", "/api/drinks/bulk", { drinkIds, isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/drinks/all", menuId] });
      toast({
        title: "Drinks updated",
        description: "Selected drinks have been updated successfully",
      });
    },
    onError: () => {
      toast({
        title: "Error",
        description: "Failed to update drinks",
        variant: "destructive",
      });
    },
  });

  return {
    drinks: allDrinks || [],
    drinksLoading: allDrinksLoading,
    createDrink: createDrinkMutation.mutate,
    createDrinkPending: createDrinkMutation.isPending,
    updateDrink: updateDrinkMutation.mutate,
    updateDrinkPending: updateDrinkMutation.isPending,
    reorderDrinks: reorderDrinksMutation.mutate,
    reorderPending: reorderDrinksMutation.isPending,
    bulkDelete: bulkDeleteMutation.mutate,
    bulkDeletePending: bulkDeleteMutation.isPending,
    bulkUpdate: bulkUpdateMutation.mutate,
    bulkUpdatePending: bulkUpdateMutation.isPending,
    duplicateDrink: duplicateDrinkMutation.mutate,
    duplicateDrinkPending: duplicateDrinkMutation.isPending,
  };
}
