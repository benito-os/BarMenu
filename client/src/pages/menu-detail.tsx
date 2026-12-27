import { useQuery } from "@tanstack/react-query";
import { useRoute, Link } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, HttpError } from "@/lib/queryClient";
import { buildOrderPayload, guestMenuQueryOptions, menuViewState, shouldRefetchMenuAfterOrderError } from "@/lib/guestMenu";
import { addTrackedOrder } from "@/lib/orderCookies";
import { OrderStatusBanner } from "@/components/OrderStatusBanner";
import { useTrackedOrders } from "@/hooks/useTrackedOrders";
import type { Menu, DrinkAvailability } from "@shared/validation";
import { GUEST_NAME_MAX, ORDER_COMMENTS_MAX } from "@shared/validation";
import { Home, Wine, Sparkles, Glasses, Check, Flame, Snowflake, ThermometerSun, Share2, QrCode, RefreshCw } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { BrandedQRCode } from "@/components/BrandedQRCode";

/**
 * Pull the guest-readable message out of an API failure. The server answers
 * 4xx with `{ error: "..." }` (rate limit, out of stock, inactive drink) and
 * apiRequest surfaces the raw body as the error message. Anything we cannot
 * parse falls back to the generic copy.
 */
function orderErrorMessage(error: unknown): string {
  const fallback = "Couldn't place the order. Please try again.";
  if (!(error instanceof Error) || !error.message) return fallback;
  try {
    const parsed = JSON.parse(error.message) as { error?: unknown };
    if (typeof parsed.error === "string" && parsed.error.trim()) {
      return parsed.error;
    }
  } catch {
    // Not JSON; fall through.
  }
  return fallback;
}

export default function MenuDetail() {
  const [, params] = useRoute("/menu/:slug");
  const slug = params?.slug;
  const { toast } = useToast();
  // "Ordered" comes from the guest's active tracked orders, the same data the
  // banner shows, so it survives a reload and clears once the drink is served.
  const { rows: orderRows, orderedDrinkIds } = useTrackedOrders();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedDrinkId, setSelectedDrinkId] = useState<string | null>(null);
  // What opened each dialog. Radix only returns focus on close to a
  // <DialogTrigger>, and these dialogs are opened from state, so without this
  // a keyboard user is dropped at the top of the page when a dialog closes.
  const orderOpenerRef = useRef<HTMLElement | null>(null);
  const shareOpenerRef = useRef<HTMLElement | null>(null);
  const [guestName, setGuestName] = useState("");
  const [comments, setComments] = useState("");
  const [asMocktail, setAsMocktail] = useState(false);
  const [qrDialogOpen, setQrDialogOpen] = useState(false);

  // One request for the menu and its drinks. Freshness rules (stale after
  // 30 s, refetch on focus) live in lib/guestMenu.ts, where they are tested.
  const {
    data: menuData,
    isLoading,
    isError: menuError,
    error: menuErrorObj,
    refetch: refetchMenu,
  } = useQuery<{ menu: Menu; drinks: DrinkAvailability[] }>({
    ...guestMenuQueryOptions(slug),
  });
  const menu = menuData?.menu;
  const drinks = menuData?.drinks;

  // A 404 is a real "menu not found"; anything else (network, 5xx) is a
  // load failure the guest can retry. Keep the two apart so bar wifi
  // dropping out never reads as "this menu does not exist".
  const viewState = menuViewState({
    isLoading,
    isError: menuError,
    isNotFound: menuErrorObj instanceof HttpError && menuErrorObj.status === 404,
    hasData: !!menu,
  });

  // The order draft belongs to one opening of the dialog. Resetting it here,
  // keyed on the dialog closing, covers every route (Cancel, Esc, tapping
  // outside, a placed order) so nothing leaks into the next drink.
  useEffect(() => {
    if (!dialogOpen) {
      setGuestName("");
      setComments("");
      setAsMocktail(false);
      setSelectedDrinkId(null);
    }
  }, [dialogOpen]);

  const orderMutation = useMutation({
    mutationFn: async ({ 
      drinkId, 
      guestName, 
      comments, 
      asMocktail 
    }: { 
      drinkId: string; 
      guestName?: string; 
      comments?: string; 
      asMocktail?: boolean;
    }) => {
      const drink = drinks?.find(d => d.id === drinkId);
      const response = await apiRequest(
        "POST",
        "/api/orders",
        buildOrderPayload({ id: drinkId, canBeMocktail: drink?.canBeMocktail }, { guestName, comments, asMocktail }, menu?.id),
      );
      return response.json();
    },
    onSuccess: (data: any, { drinkId, guestName }) => {
      const drink = drinks?.find(d => d.id === drinkId);
      
      // Track order in cookies for status checking
      if (data && data.id) {
        addTrackedOrder({
          orderId: data.id,
          drinkName: drink?.name || "Unknown Drink",
          guestName: guestName,
          timestamp: Date.now(),
          drinkId,
        });
      }
      
      // Use setTimeout to ensure dialog closes after state updates
      setTimeout(() => {
        setDialogOpen(false);
        
        toast({
          title: "Order Placed!",
          description: `Your ${drink?.name} is in the queue`,
          duration: 3000,
        });
      }, 0);
    },
    onError: (error) => {
      toast({
        title: "Order not placed",
        description: orderErrorMessage(error),
        variant: "destructive",
      });
      if (shouldRefetchMenuAfterOrderError(error)) refetchMenu();
    },
  });

  const handleOrderClick = (drinkId: string, opener: HTMLElement) => {
    orderOpenerRef.current = opener;
    setSelectedDrinkId(drinkId);
    setDialogOpen(true);
  };

  const handleOrderSubmit = () => {
    if (selectedDrinkId) {
      orderMutation.mutate({ 
        drinkId: selectedDrinkId, 
        guestName,
        comments,
        asMocktail,
      });
    }
  };

  // Group drinks by section
  const drinksBySection = drinks?.reduce((acc, drink) => {
    if (!acc[drink.section]) {
      acc[drink.section] = [];
    }
    acc[drink.section].push(drink);
    return acc;
  }, {} as Record<string, DrinkAvailability[]>) || {};

  // Use menu.sections order if available, then append any additional sections from drinks
  // This preserves admin-defined order while still showing any new sections that have drinks
  const allDrinkSections = Object.keys(drinksBySection);
  const sections = menu?.sections && menu.sections.length > 0
    ? [
        ...menu.sections.filter(section => drinksBySection[section]), // Admin-ordered sections with drinks
        ...allDrinkSections.filter(section => !menu.sections.includes(section)).sort() // Additional sections not in menu.sections
      ]
    : allDrinkSections.sort();


  if (!slug) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-muted-foreground">Invalid menu</p>
      </div>
    );
  }

  // Dynamic theming styles. Per-menu typography wins; otherwise fall through
  // to the global brand headline font (set by useApplyBrandSettings) so a
  // menu with no explicit typography still picks up the admin's brand choice
  // instead of the browser default.
  const themingStyle = menu ? {
    backgroundColor: menu.backgroundColor || undefined,
    fontFamily: menu.typography || "var(--font-headline)",
  } : {};

  const accentColor = menu?.accentColor || undefined;
  const sectionHeaderColor = menu?.sectionHeaderColor || undefined;
  const menuTitleColor = menu?.menuTitleColor || undefined;

  return (
    <div className="min-h-screen bg-background" style={themingStyle}>
      {/* Fixed Header */}
      <header className="sticky top-0 z-50 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 border-b">
        <div className="max-w-6xl mx-auto px-6 py-4">
          <div className="flex items-center justify-between gap-4">
            {/* asChild: the link itself is styled as the button. A <button>
                inside an <a> is two tab stops for one control. */}
            <Button variant="ghost" size="sm" className="min-h-11" asChild>
              <Link href="/" data-testid="button-back-home">
                <Home className="w-4 h-4 mr-2" aria-hidden="true" />
                Home
              </Link>
            </Button>
            {menu && (
              <h1 
                className="text-xl md:text-2xl font-bold text-foreground truncate flex-1 text-center"
                style={{ color: menuTitleColor }}
              >
                {menu.name}
              </h1>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11"
              onClick={(event) => {
                shareOpenerRef.current = event.currentTarget;
                setQrDialogOpen(true);
              }}
              aria-label={menu ? `Share ${menu.name}` : "Share this menu"}
              data-testid="button-share-menu"
            >
              <Share2 className="w-4 h-4 mr-2" aria-hidden="true" />
              Share
            </Button>
          </div>
        </div>
      </header>

      {/* Everything below the header is the page's main content, so screen
          reader users can jump past the header in one step. */}
      <main>
      {/* Hero Image Section */}
      {menu?.heroImageUrl && (
        <div className="relative h-64 md:h-96 w-full overflow-hidden">
          <img
            src={menu.heroImageUrl}
            alt={menu.name}
            className="absolute inset-0 w-full h-full object-cover"
            decoding="async"
            fetchPriority="high"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-black/40 to-black/60 flex items-center justify-center">
            <div className="text-center text-white px-6">
              <h2 className="text-4xl md:text-6xl font-bold mb-4">
                {menu.name}
              </h2>
              {menu.description && (
                <p className="text-lg md:text-xl max-w-2xl mx-auto">
                  {menu.description}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="max-w-6xl mx-auto px-6 py-12">
        {/* Order Status Banner - Shows active orders inline */}
        <OrderStatusBanner rows={orderRows} />
        
        {viewState === "failed" ? (
          <div className="text-center py-16 space-y-4" role="alert" data-testid="menu-load-error">
            <p className="text-lg font-medium text-foreground">Couldn't load the menu</p>
            <p className="text-muted-foreground">
              Check your connection and try again.
            </p>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => refetchMenu()}
              data-testid="button-retry-menu"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Try again
            </Button>
          </div>
        ) : viewState === "loading" ? (
          <div className="space-y-8">
            <div className="text-center space-y-4">
              <Skeleton className="h-12 w-3/4 mx-auto" />
              <Skeleton className="h-6 w-1/2 mx-auto" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <Card key={i}>
                  <CardHeader>
                    <Skeleton className="h-6 w-3/4 mb-2" />
                    <Skeleton className="h-4 w-full" />
                  </CardHeader>
                  <CardContent>
                    <Skeleton className="h-10 w-full" />
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        ) : viewState === "menu" && menu ? (
          <div className="space-y-12">
            {/* Menu Header - only show if no hero image */}
            {!menu.heroImageUrl && (
              <div className="text-center space-y-4 pb-8 border-b">
                <h2 
                  className="text-4xl md:text-5xl font-bold text-foreground"
                  style={{ color: menuTitleColor }}
                >
                  {menu.name}
                </h2>
                {menu.description && (
                  <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
                    {menu.description}
                  </p>
                )}
              </div>
            )}

            {/* Sections */}
            {sections.map((section) => (
              <section key={section} className="space-y-6">
                <h3 
                  className="text-xl md:text-2xl font-semibold uppercase tracking-wide border-l-4 pl-4"
                  style={{
                    borderLeftColor: accentColor || undefined,
                    color: sectionHeaderColor || undefined,
                    ...(accentColor ? {} : { borderLeftColor: 'hsl(var(--primary))' })
                  }}
                >
                  {section}
                </h3>
                
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {drinksBySection[section]
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                    .map((drink) => {
                      const isOrdered = orderedDrinkIds.has(drink.id);
                      const isUnavailable = !drink.isMakeable || drink.isOutOfStock;
                      
                      return (
                        <Card 
                          key={drink.id} 
                          className="flex flex-col h-full hover-elevate"
                          data-testid={`card-drink-${drink.id}`}
                        >
                          <CardHeader className="flex-1">
                            <CardTitle className="text-xl text-foreground mb-2">
                              {drink.name}
                            </CardTitle>
                            {drink.style && (
                              <Badge variant="secondary" className="w-fit mb-3">
                                {drink.style}
                              </Badge>
                            )}
                            {drink.description && (
                              <CardDescription className="text-sm leading-relaxed">
                                {drink.description}
                              </CardDescription>
                            )}
                            
                            {/* Badges row */}
                            <div className="flex flex-wrap gap-2 pt-3">
                              {drink.isOutOfStock && (
                                <Badge variant="destructive" className="text-xs">
                                  Out of stock
                                </Badge>
                              )}
                              {!drink.isOutOfStock && drink.missingIngredients.length > 0 && (
                                <Badge variant="secondary" className="text-xs">
                                  Missing ingredients
                                </Badge>
                              )}
                              {drink.isMocktail && (
                                <Badge variant="outline" className="text-xs">
                                  <Sparkles className="w-3 h-3 mr-1" />
                                  Non-Alcoholic
                                </Badge>
                              )}
                              {drink.canBeMocktail && !drink.isMocktail && (
                                <Badge variant="secondary" className="text-xs">
                                  <Sparkles className="w-3 h-3 mr-1" />
                                  Mocktail Available
                                </Badge>
                              )}
                              {drink.temperature === "hot" && (
                                <Badge variant="outline" className="text-xs">
                                  <Flame className="w-3 h-3 mr-1" />
                                  Hot
                                </Badge>
                              )}
                              {drink.temperature === "cold" && (
                                <Badge variant="outline" className="text-xs">
                                  <Snowflake className="w-3 h-3 mr-1" />
                                  Cold
                                </Badge>
                              )}
                              {drink.temperature === "room_temp" && (
                                <Badge variant="outline" className="text-xs">
                                  <ThermometerSun className="w-3 h-3 mr-1" />
                                  Room Temp
                                </Badge>
                              )}
                              {drink.isStirred && (
                                <Badge variant="outline" className="text-xs">
                                  <Wine className="w-3 h-3 mr-1" />
                                  Stirred
                                </Badge>
                              )}
                              {drink.isShaken && (
                                <Badge variant="outline" className="text-xs">
                                  <Glasses className="w-3 h-3 mr-1" />
                                  Shaken
                                </Badge>
                              )}
                              {drink.baseSpirit && (
                                <Badge variant="outline" className="text-xs">
                                  {drink.baseSpirit}
                                </Badge>
                              )}
                            </div>
                          </CardHeader>
                          
                          <CardContent>
                            {/* min-h-11 = 44px: the one action a guest takes
                                on this page, so it gets a full thumb target. */}
                            <Button
                              className={`w-full min-h-11 text-base ${isOrdered ? "opacity-50 cursor-default" : ""}`}
                              onClick={(event) => {
                                if (!isOrdered) handleOrderClick(drink.id, event.currentTarget);
                              }}
                              // An ordered drink is aria-disabled, not disabled:
                              // focus returns to this button when the order
                              // dialog closes, and a disabled button cannot
                              // take it (focus would drop to the page top).
                              disabled={orderMutation.isPending || (isUnavailable && !isOrdered)}
                              aria-disabled={isOrdered || undefined}
                              // The accessible name starts with the visible
                              // text, so voice control ("tap Request This
                              // Drink") and screen readers agree (WCAG 2.5.3).
                              aria-label={
                                isOrdered
                                  ? `Ordered: ${drink.name}`
                                  : isUnavailable
                                    ? `Unavailable: ${drink.name}`
                                    : `Request This Drink: ${drink.name}`
                              }
                              data-testid={`button-order-${drink.id}`}
                            >
                              {isOrdered ? (
                                <>
                                  <Check className="w-4 h-4 mr-2" aria-hidden="true" />
                                  Ordered
                                </>
                              ) : isUnavailable ? (
                                "Unavailable"
                              ) : (
                                "Request This Drink"
                              )}
                            </Button>
                            {drink.missingIngredients.length > 0 && (
                              <p className="text-xs text-muted-foreground mt-2">
                                Missing: {drink.missingIngredients.join(", ")}
                              </p>
                            )}
                          </CardContent>
                        </Card>
                      );
                    })}
                </div>
              </section>
            ))}

            {sections.length === 0 && (
              <div className="text-center py-16">
                <p className="text-muted-foreground text-lg">
                  No drinks available on this menu yet.
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center py-16">
            <p className="text-muted-foreground text-lg">Menu not found</p>
            <Link href="/">
              <Button variant="outline" className="mt-4">
                <Home className="w-4 h-4 mr-2" />
                Back to Home
              </Button>
            </Link>
          </div>
        )}
      </div>
      </main>

      {/* Guest Name Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent
          data-testid="dialog-guest-name"
          className="max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            orderOpenerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Complete Your Order</DialogTitle>
            <DialogDescription>
              Add your details and any special requests for this drink
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="guest-name">Your Name (Optional)</Label>
              <Input
                id="guest-name"
                data-testid="input-guest-name"
                placeholder="e.g., Alex"
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                maxLength={GUEST_NAME_MAX}
                autoComplete="given-name"
                enterKeyHint="next"
              />
            </div>

            {/* Show mocktail checkbox only if drink can be made as mocktail */}
            {selectedDrinkId && drinks?.find(d => d.id === selectedDrinkId)?.canBeMocktail && (
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="as-mocktail"
                  data-testid="checkbox-as-mocktail"
                  checked={asMocktail}
                  onCheckedChange={(checked) => setAsMocktail(checked as boolean)}
                />
                <Label 
                  htmlFor="as-mocktail" 
                  className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4" />
                    <span>Make this as a mocktail (non-alcoholic)</span>
                  </div>
                </Label>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="comments">Special Requests (Optional)</Label>
              <Textarea
                id="comments"
                data-testid="textarea-comments"
                placeholder="e.g., Extra ice, no garnish, make it sweeter..."
                value={comments}
                onChange={(e) => setComments(e.target.value)}
                rows={3}
                maxLength={ORDER_COMMENTS_MAX}
                className="resize-none"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setDialogOpen(false);
              }}
              data-testid="button-cancel-order"
            >
              Cancel
            </Button>
            <Button
              className="min-h-11"
              onClick={handleOrderSubmit}
              disabled={orderMutation.isPending}
              data-testid="button-confirm-order"
            >
              {orderMutation.isPending ? "Placing Order..." : "Place Order"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Share QR Code Dialog */}
      <Dialog open={qrDialogOpen} onOpenChange={setQrDialogOpen}>
        <DialogContent
          data-testid="dialog-share-qr"
          className="max-w-md"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            shareOpenerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="w-5 h-5" />
              Share {menu?.name}
            </DialogTitle>
            <DialogDescription>
              Scan to view this menu or share the link with friends
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            {menu && (
              <BrandedQRCode
                url={window.location.href}
                menuName={menu.name}
                slug={menu.slug}
                size={200}
                fgColor={menu.accentColor || "#1a1a1a"}
                bgColor="#ffffff"
                showActions={true}
                showDownload={true}
                showShare={true}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
