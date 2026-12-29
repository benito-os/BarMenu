import { useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { apiErrorMessage } from "@/lib/apiError";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Lock } from "lucide-react";

export default function DashboardLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const loginMutation = useMutation({
    mutationFn: async ({ username, password }: { username: string; password: string }) => {
      return apiRequest("POST", "/api/auth/login", { username, password });
    },
    onSuccess: () => {
      toast({
        title: "Login Successful",
        description: "Welcome to the dashboard",
      });
      // Seed the auth cache with the truth we already know — the server just
      // confirmed the session. Previously we called invalidateQueries here,
      // but this page has no observer on /api/auth/check, so invalidation only
      // marked the entry stale; the next page (DashboardLayout) would then
      // read the stale "not authenticated" value, bounce back to login, and
      // only sync after a second click. setQueryData fixes the race
      // synchronously and lets us drop the 100ms setTimeout hack.
      queryClient.setQueryData(["/api/auth/check"], { isAuthenticated: true });
      // Settings fetched before login are the guest view (branding only).
      // Drop them so the dashboard loads the full settings, not a cached
      // partial copy that lacks the queue thresholds and the rate limit.
      queryClient.resetQueries({ queryKey: ["/api/settings"] });
      // The menu list fetched before login holds active menus only. Drop it
      // (and nothing under it, such as a guest menu page) for the full list.
      queryClient.resetQueries({ queryKey: ["/api/menus"], exact: true });
      setLocation("/dashboard");
    },
    onError: (error: any) => {
      toast({
        title: "Login Failed",
        description: apiErrorMessage(error, "Invalid password"),
        variant: "destructive",
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (username && password) {
      loginMutation.mutate({ username, password });
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto w-12 h-12 bg-primary rounded-full flex items-center justify-center mb-4">
            <Lock className="w-6 h-6 text-primary-foreground" />
          </div>
          <CardTitle className="text-3xl font-serif">Bar Flores</CardTitle>
          <CardDescription>Dashboard Login</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="username" className="text-sm font-medium">
                Username
              </label>
              <Input
                id="username"
                name="username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                disabled={loginMutation.isPending}
                aria-describedby="username-hint"
                data-testid="input-username"
              />
              <p id="username-hint" className="text-xs text-muted-foreground">
                The username is <code className="bg-muted px-1 rounded">admin</code>. The
                password is the <code className="bg-muted px-1 rounded">DASHBOARD_PASSWORD</code> secret.
              </p>
            </div>
            <div className="space-y-2">
              <label htmlFor="password" className="text-sm font-medium">
                Password
              </label>
              <Input
                id="password"
                name="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                disabled={loginMutation.isPending}
                data-testid="input-password"
              />
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={loginMutation.isPending || !username || !password}
              data-testid="button-login"
            >
              {loginMutation.isPending ? "Logging in..." : "Login"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
