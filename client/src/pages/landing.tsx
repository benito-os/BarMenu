import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SplashScreen, useSplashScreen } from "@/components/SplashScreen";
import { useSettings } from "@/hooks/useSettings";
import type { Menu } from "@shared/validation";
import heroAvif from "@assets/generated_images/Bar_hero_cocktails_overhead_0be3299c.avif";
import heroWebp from "@assets/generated_images/Bar_hero_cocktails_overhead_0be3299c.webp";
import heroJpeg from "@assets/generated_images/Bar_hero_cocktails_overhead_0be3299c.jpg";
import { Calendar, Sparkles, RefreshCw } from "lucide-react";
import { menuPath } from "@/lib/menuUrl";

export default function Landing() {
  const { data: menus, isLoading, isError, refetch } = useQuery<Menu[]>({
    queryKey: ["/api/menus"],
  });
  const { settings } = useSettings();
  const { showSplash, dismissSplash } = useSplashScreen();

  const activeMenu = menus?.find(m => m.isActive);
  // Brand settings come from /dashboard/settings. Logo + welcome message
  // replace the default brand mark + tagline; fonts come from the global
  // CSS variables set by useApplyBrandSettings in App.tsx.
  const brandLogo = settings.brandingLogoUrl;
  const tagline = settings.welcomeMessage || "Whimsical drinks with friends";

  return (
    <div className="min-h-screen bg-background">
      <SplashScreen 
        show={showSplash} 
        onComplete={dismissSplash}
        duration={2500}
      />
      {/* Hero Section */}
      <div className="relative h-[60vh] w-full overflow-hidden">
        {/* AVIF first, then WebP, then JPEG for anything older. width/height
            are the image's intrinsic size so the browser reserves the box
            before it loads; the classes still stretch it to cover the hero. */}
        <picture>
          <source srcSet={heroAvif} type="image/avif" />
          <source srcSet={heroWebp} type="image/webp" />
          <img
            src={heroJpeg}
            alt="Craft cocktails at Bar Flores"
            className="absolute inset-0 w-full h-full object-cover"
            width={1408}
            height={768}
            decoding="async"
            fetchPriority="high"
          />
        </picture>
        {/* Dark gradient overlay */}
        <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/50 to-black/70" />
        
        {/* Hero content */}
        <div className="relative h-full flex flex-col items-center justify-center px-6 text-center">
          {brandLogo ? (
            <img
              src={brandLogo}
              alt="Bar Flores"
              className="h-24 md:h-32 lg:h-40 w-auto mb-4 drop-shadow-lg"
              data-testid="landing-brand-logo"
            />
          ) : (
            <h1 className="font-headline text-5xl md:text-6xl lg:text-7xl font-bold text-white mb-4 tracking-tight">
              Bar Flores
            </h1>
          )}
          <p className="font-body text-lg md:text-xl text-white/90 mb-8 max-w-2xl">
            {tagline}
          </p>
          {activeMenu && (
            <Link href={menuPath(activeMenu.slug)}>
              <Button
                size="lg"
                className="text-base px-8"
                data-testid="button-view-tonights-menu"
              >
                <Sparkles className="w-4 h-4 mr-2" />
                View Tonight's Menu
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* Menu Grid Section */}
      <div className="max-w-7xl mx-auto px-6 py-16">
        <div className="mb-12">
          <h2 className="font-body text-2xl md:text-3xl font-semibold text-foreground mb-2 uppercase tracking-wide">
            Our Menus
          </h2>
          <p className="font-body text-muted-foreground">
            Explore our curated collection of seasonal and event-specific cocktail experiences
          </p>
        </div>

        {isError ? (
          <div className="text-center py-16 space-y-4" role="alert" data-testid="menus-load-error">
            <p className="text-lg font-medium text-foreground">Couldn't load the menus</p>
            <p className="text-muted-foreground">Check your connection and try again.</p>
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => refetch()}
              data-testid="button-retry-menus"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Try again
            </Button>
          </div>
        ) : isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2, 3, 4].map((i) => (
              <Card key={i}>
                <CardHeader>
                  <Skeleton className="h-8 w-3/4 mb-2" />
                  <Skeleton className="h-4 w-full" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="h-10 w-32" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {menus?.map((menu) => (
              <Link key={menu.id} href={menuPath(menu.slug)}>
                {/* 4px left stripe in the menu's accent color so each card
                    carries the same identity its detail page has. Falls back
                    to transparent when the admin hasn't set an accent. */}
                <Card
                  className="hover-elevate active-elevate-2 cursor-pointer transition-all h-full border-l-4"
                  style={{ borderLeftColor: menu.accentColor || "transparent" }}
                  data-testid={`card-menu-${menu.slug}`}
                >
                  <CardHeader className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle
                        className="font-headline text-2xl"
                        style={{ color: menu.menuTitleColor || undefined }}
                      >
                        {menu.name}
                      </CardTitle>
                      {menu.isActive && (
                        // When the menu has an accent color, tint the badge
                        // with it (assumes accent has enough contrast against
                        // white text — the admin's choice). Otherwise use the
                        // default primary-coloured badge.
                        <Badge
                          variant={menu.accentColor ? undefined : "default"}
                          className="shrink-0"
                          style={
                            menu.accentColor
                              ? { backgroundColor: menu.accentColor, color: "#fff" }
                              : undefined
                          }
                          data-testid="badge-active-tonight"
                        >
                          Active Tonight
                        </Badge>
                      )}
                    </div>
                    {menu.description && (
                      <CardDescription className="text-base leading-relaxed">
                        {menu.description}
                      </CardDescription>
                    )}
                  </CardHeader>
                  <CardContent>
                    <Button 
                      variant="outline" 
                      className="w-full sm:w-auto"
                      data-testid={`button-view-menu-${menu.slug}`}
                    >
                      <Calendar className="w-4 h-4 mr-2" />
                      View Menu
                    </Button>
                  </CardContent>
                </Card>
              </Link>
            ))}
          </div>
        )}

        {!isLoading && !isError && menus?.length === 0 && (
          <div className="text-center py-16">
            <p className="text-muted-foreground text-lg">
              No menus available at the moment. Check back soon!
            </p>
          </div>
        )}
      </div>

      {/* Public footer with a discoverable About link. Curious guests and
          forkers landing on the site can find the project's source from
          here without having to know the /about URL. */}
      <footer className="border-t mt-8">
        <div className="max-w-7xl mx-auto px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-muted-foreground font-body">
          <span>© {new Date().getFullYear()} Bar Flores</span>
          <Link
            href="/about"
            className="hover:text-foreground transition-colors"
            data-testid="link-about"
          >
            About this project
          </Link>
        </div>
      </footer>
    </div>
  );
}
