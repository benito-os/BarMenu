import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/apiError";
import { useLocation } from "wouter";

export function useDashboardAuth() {
  const { toast } = useToast();
  const [, setLocation] = useLocation();

  const { data: authStatus, isLoading: authLoading, isError: authFailed } = useQuery<{ isAuthenticated: boolean }>({
    queryKey: ["/api/auth/check"],
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      return apiRequest("POST", "/api/auth/logout", {});
    },
    onSuccess: () => {
      queryClient.clear();
      setLocation("/dashboard-login");
      toast({
        title: "Logged Out",
        description: "You have been logged out successfully",
      });
    },
    onError: (error: unknown) => {
      toast({
        title: "Error",
        description: apiErrorMessage(error, "Failed to log out"),
        variant: "destructive",
      });
    },
  });

  return {
    authStatus,
    authLoading,
    authFailed,
    isAuthenticated: authStatus?.isAuthenticated || false,
    logout: () => logoutMutation.mutate(),
    logoutPending: logoutMutation.isPending,
  };
}
