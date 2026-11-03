import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      {
        title: "Divine Perception 11:11 — Purchase & GST Hub",
        description:
          "Parikha's hub for Divine Perception 11:11: invoices, monthly GST, raw materials and stash transfers in one playful place.",
        property: [
          { property: "og:title", content: "Divine Perception 11:11 — Purchase & GST Hub" },
          {
            property: "og:description",
            content: "Invoices, monthly GST and raw materials for Divine Perception 11:11.",
          },
          { property: "og:type", content: "website" },
        ],
        name: [{ name: "twitter:card", content: "summary_large_image" }],
      },
    ],
  }),
  component: Index,
});

function Index() {
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      navigate({ to: data.session ? "/dashboard" : "/auth", replace: true });
    });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  return (
    <div className="grid min-h-[70vh] place-items-center p-8">
      <div className="rounded-3xl border-[3px] border-foreground bg-card px-8 py-6 shadow-pop">
        <p className="font-display text-lg font-bold">Opening Divine Perception 11:11…</p>
      </div>
    </div>
  );
}
