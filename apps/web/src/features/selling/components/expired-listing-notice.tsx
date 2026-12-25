"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/primitives/button";
import { getListingStats, renewListing } from "@/lib/products/management";
import type { Listing } from "@/mocks/data";

/** For a hidden listing whose display period ran out: renewing shows it again. */
export function ExpiredListingNotice({
  listing,
  onRelisted,
}: {
  listing: Listing;
  onRelisted: () => void;
}) {
  const [expiredAt, setExpiredAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getListingStats(listing.id)
      .then((stats) => {
        if (!active) return;
        const lapsed =
          stats.canRenew &&
          stats.expiresAt !== null &&
          Date.parse(stats.expiresAt) <= Date.now();
        setExpiredAt(lapsed ? stats.expiresAt : null);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [listing.id]);
  if (!expiredAt) return null;
  async function relist() {
    setBusy(true);
    setError("");
    try {
      await renewListing(listing.id);
      onRelisted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa xử lý được.");
      setBusy(false);
    }
  }
  return (
    <div className="listing-manage" role="group" aria-label={`Gia hạn tin ${listing.name}`}>
      <p className="small muted">
        Tin đã hết hạn hiển thị từ {new Date(expiredAt).toLocaleDateString("vi-VN")}.
        Gia hạn để hiện lại.
      </p>
      <div className="action-row">
        <Button variant="outline" disabled={busy} onClick={relist}>
          {busy ? "Đang gia hạn…" : "Gia hạn và hiện lại"}
        </Button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
