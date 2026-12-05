import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Switch, Router as WouterRouter } from "wouter";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/not-found";
import { AdminApp } from "@/admin/AdminApp";
import { ErrorBoundary } from "@/components/error-boundary";
import { ProductPage } from "@/storefront/ProductPage";

const queryClient = new QueryClient();
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

function Router() {
  return <ErrorBoundary><Switch><Route path="/" component={ProductPage} /><Route path="/admin" component={AdminApp} /><Route component={NotFound} /></Switch></ErrorBoundary>;
}

export default function App() {
  useEffect(() => {
    const ping = () => { void fetch("/api/healthz", { cache: "no-store" }).catch(() => undefined); };
    ping();
    const interval = window.setInterval(ping, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={basePath}><Router /></WouterRouter><Toaster /></TooltipProvider></QueryClientProvider>;
}
