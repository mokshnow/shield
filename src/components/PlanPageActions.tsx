"use client";

import { useState } from "react";

type Props = {
  planId: string;
};

export function PlanPageActions({ planId }: Props) {
  const [status, setStatus] = useState<string | null>(null);

  async function copyLink() {
    const url = `${window.location.origin}/plan/${planId}`;
    await navigator.clipboard.writeText(url);
    setStatus("Link copied");
  }

  return (
    <div className="share-plan plan-page-actions">
      <div className="share-plan-actions">
        <button type="button" className="ghost" onClick={copyLink}>
          Copy link
        </button>
      </div>
      {status ? (
        <p className="share-status" role="status">
          {status}
        </p>
      ) : (
        <p className="share-hint">Share this plan link</p>
      )}
    </div>
  );
}
