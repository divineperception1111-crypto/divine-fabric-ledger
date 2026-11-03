import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      {
        title: "Sign in — Divine Perception 11:11",
        description: "Sign in to the Divine Perception 11:11 purchase, GST and materials hub.",
        property: [
          { property: "og:title", content: "Sign in — Divine Perception 11:11" },
          {
            property: "og:description",
            content: "Sign in to the Divine Perception 11:11 hub.",
          },
          { property: "og:type", content: "website" },
        ],
        name: [{ name: "twitter:card", content: "summary_large_image" }],
      },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      });
      setBusy(false);
      if (error) {
        setError(error.message);
        return;
      }
      if (data.session) {
        navigate({ to: "/dashboard", replace: true });
      } else {
        setMessage("Check your email — click the confirmation link, then sign in here.");
      }
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    navigate({ to: "/dashboard", replace: true });
  }

  async function oauth(provider: "google" | "lovable") {
    setError(null);
    const result = await lovable.auth.signInWithOAuth(provider, {
      redirect_uri: window.location.origin,
    });
    if (result.error) setError(result.error.message);
    if (result.redirected) return;
  }

  const inputClass =
    "w-full rounded-xl border-[3px] border-foreground bg-card px-3 py-2 text-sm font-semibold shadow-pop-sm outline-none focus:bg-sun/40";

  return (
    <div className="grid min-h-[80vh] place-items-center p-4">
      <div className="w-full max-w-md rounded-3xl border-[3px] border-foreground bg-card p-6 shadow-pop">
        <div className="mb-5 text-center">
          <span className="mx-auto mb-3 grid size-14 place-items-center rounded-2xl border-[3px] border-foreground bg-primary font-display text-xl font-extrabold text-primary-foreground shadow-pop-sm">
            11
          </span>
          <h1 className="font-display text-2xl font-extrabold">Divine Perception 11:11</h1>
          <p className="text-sm font-semibold text-muted-foreground">
            {mode === "signin" ? "Welcome back, Parikha!" : "Set up your account"}
          </p>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2">
          {(["signin", "signup"] as const).map((m) => (
            <button
              key={m}
              onClick={() => {
                setMode(m);
                setError(null);
                setMessage(null);
              }}
              className={
                "rounded-xl border-[3px] border-foreground px-3 py-1.5 font-display text-sm font-bold shadow-pop-sm press " +
                (mode === m ? "bg-primary text-primary-foreground" : "bg-secondary")
              }
            >
              {m === "signin" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="grid gap-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className={inputClass}
          />
          <input
            type="password"
            required
            minLength={6}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
            className={inputClass}
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl border-[3px] border-foreground bg-primary px-4 py-2.5 font-display font-extrabold text-primary-foreground shadow-pop press disabled:opacity-60"
          >
            {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-xs font-bold text-muted-foreground">
          <span className="h-[2px] flex-1 bg-foreground/20" />
          or
          <span className="h-[2px] flex-1 bg-foreground/20" />
        </div>

        <div className="grid gap-2">
          <button
            onClick={() => oauth("google")}
            className="rounded-xl border-[3px] border-foreground bg-sky px-4 py-2.5 font-display font-bold shadow-pop-sm press"
          >
            Continue with Google
          </button>
          <button
            onClick={() => oauth("lovable")}
            className="rounded-xl border-[3px] border-foreground bg-mint px-4 py-2.5 font-display font-bold shadow-pop-sm press"
          >
            Continue with Lovable
          </button>
        </div>

        {error && (
          <p className="mt-4 rounded-xl border-[3px] border-foreground bg-destructive px-3 py-2 text-center text-sm font-bold text-destructive-foreground">
            {error}
          </p>
        )}
        {message && (
          <p className="mt-4 rounded-xl border-[3px] border-foreground bg-sun px-3 py-2 text-center text-sm font-bold">
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
