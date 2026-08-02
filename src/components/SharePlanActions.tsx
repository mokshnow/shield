"use client";

import { useState } from "react";
import type { ShareablePlan } from "@/lib/hedge/plan";

type Props = {
  plan: ShareablePlan;
};

export function SharePlanActions({ plan }: Props) {
  const [status, setStatus] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);

  async function saveAndCopyLink() {
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch("/api/plans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(plan),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to save plan");
      }
      const url = `${window.location.origin}${data.path as string}`;
      setShareUrl(url);
      await navigator.clipboard.writeText(url);
      setStatus("Link copied");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Could not share plan");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="share-plan">
      <div className="share-plan-actions">
        <button type="button" className="cta" onClick={saveAndCopyLink} disabled={saving}>
          {saving ? "Saving…" : "Copy share link"}
        </button>
        {shareUrl ? (
          <a className="ghost share-open" href={shareUrl} target="_blank" rel="noreferrer">
            Open plan →
          </a>
        ) : null}
      </div>
      {status ? (
        <p className="share-status" role="status">
          {status}
        </p>
      ) : (
        <p className="share-hint">Share with a partner or accountant</p>
      )}
    </div>
  );
}
