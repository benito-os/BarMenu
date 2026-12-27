import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clock, CheckCircle2, ChefHat } from "lucide-react";
import type { TrackedOrderRow } from "@/lib/trackedOrders";

export function OrderStatusBanner({ rows }: { rows: TrackedOrderRow[] }) {
  const activeOrders = rows.filter((row) => row.kind === "active");
  const failedOrders = rows.filter((row) => row.kind === "unavailable");

  // Don't show banner if no active orders and no failed fetches
  if (rows.length === 0) {
    return null;
  }

  // NOTE: The semantic mapping for "requested" intentionally uses the info
  // (blue) palette to match the dashboard queue's "Requested" badge. The
  // previous OrderStatusBanner used yellow for requested and blue for
  // in_progress — guests and the bartender saw the same order in two
  // different colors. Aligning here so the guest's status banner mirrors
  // exactly what the bartender sees on the queue page.
  const getStatusInfo = (status: string) => {
    switch (status) {
      case "requested":
        return {
          icon: Clock,
          label: "Requested",
          color: "text-info-soft-foreground",
          bgColor: "bg-info-soft",
        };
      case "in_progress":
        return {
          icon: ChefHat,
          label: "In Progress",
          color: "text-warning-soft-foreground",
          bgColor: "bg-warning-soft",
        };
      default:
        return {
          icon: Clock,
          label: "Pending",
          color: "text-muted-foreground",
          bgColor: "bg-muted",
        };
    }
  };

  return (
    // role="status" + aria-live so a screen reader hears "In Progress" when
    // the bartender starts the drink, without stealing focus from the menu.
    <div className="mb-8" role="status" aria-live="polite" data-testid="order-status-banner">
      <Card className="border-primary/20 bg-primary/5">
        <div className="p-4 md:p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5" />
              Your Active Orders
            </h3>
            <Badge variant="secondary" data-testid="order-count-badge">
              {activeOrders.length} {activeOrders.length === 1 ? "order" : "orders"}
            </Badge>
          </div>

          <div className="space-y-3">
            {activeOrders.map((order) => {
              const statusInfo = getStatusInfo(order.status);
              const StatusIcon = statusInfo.icon;

              return (
                <div
                  key={order.id}
                  className={`flex items-center justify-between p-3 rounded-lg ${statusInfo.bgColor}`}
                  data-testid={`order-item-${order.id}`}
                >
                  <div className="flex items-center gap-3 flex-1">
                    <StatusIcon className={`w-5 h-5 ${statusInfo.color}`} />
                    <div className="flex-1">
                      <p className="font-medium text-foreground">
                        {order.drinkName || "Your Drink"}
                      </p>
                      {order.guestName && (
                        <p className="text-sm text-muted-foreground">
                          For: {order.guestName}
                        </p>
                      )}
                      {order.asMocktail && (
                        <p className="text-sm text-muted-foreground">
                          ✨ Mocktail version
                        </p>
                      )}
                      {order.comments && (
                        <p className="text-sm text-muted-foreground italic">
                          Note: {order.comments}
                        </p>
                      )}
                    </div>
                  </div>

                  <Badge 
                    variant="outline" 
                    className={statusInfo.color}
                    data-testid={`order-status-${order.id}`}
                  >
                    {statusInfo.label}
                  </Badge>
                </div>
              );
            })}

            {/* Show orders that failed to fetch (network issues) */}
            {failedOrders.map(({ id: orderId, drinkName }) => {
              return (
                <div
                  key={orderId}
                  className="flex items-center justify-between p-3 rounded-lg bg-muted"
                  data-testid={`order-item-loading-${orderId}`}
                >
                  <div className="flex items-center gap-3 flex-1">
                    <Clock className="w-5 h-5 text-muted-foreground animate-pulse" />
                    <div className="flex-1">
                      <p className="font-medium text-foreground">
                        {drinkName || "Your Drink"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        Status temporarily unavailable, retrying...
                      </p>
                    </div>
                  </div>

                  <Badge variant="outline" className="text-muted-foreground">
                    Loading
                  </Badge>
                </div>
              );
            })}
          </div>

          <p className="text-xs text-muted-foreground mt-4 text-center">
            Order status updates automatically. Completed orders will be removed from this list.
          </p>
        </div>
      </Card>
    </div>
  );
}
