import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Mail, Lock, Loader2, Hotel } from "lucide-react";
import { toast } from "sonner";
import { auth, useAuthLifecycle, hasSupabaseConfig } from "@/lib/auth-mock";
import { dashboardPathForUser } from "@/lib/crm/access";
import { isLocalItineraryPdfTest, LOCAL_ITINERARY_PDF_TEST_PATH } from "@/lib/local-itinerary-pdf-test";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Sign in — MP Tourism Operations Hub" },
      { name: "description", content: "Sign in to the MP Tourism internal operations dashboard." },
    ],
  }),
  ssr: false,
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const authState = useAuthLifecycle();
  const user = authState.user;
  const localPdfTest = isLocalItineraryPdfTest();

  useEffect(() => {
    // A no-cloud, localhost-only route for PDF import inspection.
    // This is NOT an authenticated CRM session and cannot save or publish.
    if (localPdfTest) {
      navigate({ to: LOCAL_ITINERARY_PDF_TEST_PATH, replace: true });
    }
  }, [localPdfTest, navigate]);

  useEffect(() => {
    if (user && authState.profileStatus === "ready") {
      auth.logRedirect("login route; authenticated profile ready");
      navigate({ to: dashboardPathForUser(user) });
    }
  }, [authState.profileStatus, user, navigate]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const res = await auth.signIn(email, password);
    setPassword("");
    setLoading(false);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success(`Welcome back, ${res.user.name.split(" ")[0]}!`);
  }

  if (
    !authState.initialized ||
    authState.sessionStatus === "loading" ||
    authState.profileStatus === "loading"
  ) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">
        Restoring your session…
      </div>
    );
  }

  if (user && authState.profileStatus === "ready") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-600">
        Opening your workspace…
      </div>
    );
  }

  if (user && (authState.profileStatus === "error" || authState.profileStatus === "denied")) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-bold">
            {authState.profileStatus === "denied"
              ? "Employee access is disabled"
              : "Employee verification temporarily unavailable"}
          </h1>
          <p role="alert" className="mt-3 text-sm text-slate-600">
            {authState.profileError || "Employee access details could not be verified."}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            {authState.profileStatus !== "denied" && (
              <Button onClick={() => void auth.revalidate()}>Retry access check</Button>
            )}
            <Button variant="outline" onClick={() => void auth.signOut()}>
              Sign out
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-2">
      {/* Brand panel */}
      <div className="relative hidden lg:flex flex-col justify-between p-12 text-white overflow-hidden bg-primary">
        <div
          className="absolute inset-0 opacity-90"
          style={{
            backgroundImage:
              "linear-gradient(135deg, oklch(0.32 0.06 200) 0%, oklch(0.42 0.08 210) 60%, oklch(0.55 0.1 195) 100%)",
          }}
        />
        <div
          className="absolute inset-0 opacity-25"
          style={{
            backgroundImage:
              "radial-gradient(ellipse at top right, oklch(0.85 0.15 80) 0%, transparent 55%), radial-gradient(ellipse at bottom left, oklch(0.55 0.1 195) 0%, transparent 50%)",
          }}
        />
        <div className="relative z-10 flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-gold flex items-center justify-center shadow-lg">
            <span className="text-gold-foreground font-bold">MP</span>
          </div>
          <div>
            <div className="font-semibold text-lg leading-tight">MP Tourism</div>
            <div className="text-xs text-white/70 leading-tight">Operations Hub</div>
          </div>
        </div>

        <div className="relative z-10 space-y-6 max-w-md">
          <h1 className="text-4xl font-bold leading-tight">
            Manage hotels, rates &amp; seasons — all in one place.
          </h1>
          <p className="text-white/80 leading-relaxed">
            A modern internal platform for tourism operations. Built to scale across travels,
            operations, and beyond.
          </p>
          <div className="flex items-center gap-3 text-sm text-white/70">
            <Hotel className="h-4 w-4" />
            <span>Hotels module · v1.0</span>
          </div>
        </div>

        <div className="relative z-10 text-xs text-white/50">
          © {new Date().getFullYear()} MP Tourism. Internal use only.
        </div>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center p-6 sm:p-12 bg-background">
        <div className="w-full max-w-md space-y-8">
          <div className="lg:hidden flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-primary flex items-center justify-center">
              <span className="text-primary-foreground font-bold text-sm">MP</span>
            </div>
            <div className="font-semibold">MP Tourism Hub</div>
          </div>

          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-tight">Sign in to your account</h2>
            <p className="text-sm text-muted-foreground">
              Enter your credentials to access the operations dashboard.
            </p>
          </div>

          {!hasSupabaseConfig && (localPdfTest ? (
            <div role="status" className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-semibold">Local PDF testing mode is enabled.</p>
              <p>This workspace does not require Cloud login to test PDF auto-fill. Existing CRM access and Save / Portal actions remain disabled.</p>
              <Button type="button" className="w-full" onClick={() => navigate({ to: LOCAL_ITINERARY_PDF_TEST_PATH })}>
                Open Itinerary Builder — PDF Test
              </Button>
            </div>
          ) : (
            <p role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">
              Cloud authentication is not configured. Real CRM sign-in requires Supabase environment configuration.
              For a no-cloud PDF auto-fill test, start the local development server with VITE_LOCAL_PDF_BUILDER=enabled.
            </p>
          ))}
          <form onSubmit={submit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">Employee ID / Admin Email</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="email"
                  type="text"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="EMP-0001 or admin@mptourism.in"
                  className="pl-9 h-11"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
              </div>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="pl-9 h-11"
                />
              </div>
            </div>

            <Button
              type="submit"
              disabled={loading || !hasSupabaseConfig}
              className="w-full h-11 text-sm font-semibold"
            >
              {loading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Sign in
            </Button>
          </form>

          <div className="rounded-lg border border-dashed border-border bg-muted/40 p-4 text-xs text-muted-foreground">
            For password help, contact the administrator. Access is issued individually by an
            authorised administrator. Shared accounts and public self-registration are disabled.
          </div>
        </div>
      </div>
    </div>
  );
}
