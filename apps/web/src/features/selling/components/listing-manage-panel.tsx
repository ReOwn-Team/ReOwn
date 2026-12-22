"use client";
import { useCallback, useEffect, useState } from "react";
import { Eye, Heart } from "lucide-react";
import { Button } from "@/components/primitives/button";
import { Dialog } from "@/components/ui/dialog";
import {
  bumpListing,
  changeListingPrice,
  getListingStats,
  renewListing,
  type ListingStats,
} from "@/lib/products/management";
import { money, type Listing } from "@/mocks/data";

const fmt = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "short",
  timeStyle: "short",
});
const when = (iso: string) => fmt.format(new Date(iso));

/**
 * Seller tools for one visible listing: views, favorites, bump, renew and
 * price edit. Availability comes from the API (the source of truth).
 */
export function ListingManagePanel({
  listing,
  onPriceChanged,
  onNotify,
}: {
  listing: Listing;
  onPriceChanged: (price: number) => void;
  onNotify: (message: string) => void;
}) {
  const [stats, setStats] = useState<ListingStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const [price, setPrice] = useState("");
  const load = useCallback(
    () =>
      getListingStats(listing.id)
        .then(setStats)
        .catch(() => setStats(null)),
    [listing.id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      onNotify(done);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa xử lý được.");
      await load();
    } finally {
      setBusy(false);
    }
  }
  async function savePrice() {
    const value = Number(price.replace(/\D/g, ""));
    if (!Number.isInteger(value) || value < 1 || value === listing.price) {
      setError("Nhập giá mới khác giá hiện tại.");
      return;
    }
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await changeListingPrice(listing.id, value);
      onPriceChanged(value);
      onNotify("Đã cập nhật giá.");
      setEditing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Chưa xử lý được.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="listing-manage" role="group" aria-label={`Công cụ cho tin ${listing.name}`}>
      {stats && (
        <p className="small muted listing-manage-stats">
          <span>
            <Eye size={16} aria-hidden="true" /> {stats.viewCount} lượt xem
          </span>
          <span>
            <Heart size={16} aria-hidden="true" /> {stats.favoriteCount} lượt lưu
          </span>
          {stats.expiresAt && <span>Hết hạn: {when(stats.expiresAt)}</span>}
        </p>
      )}
      <div className="action-row">
        <Button
          variant="outline"
          disabled={busy || (stats ? !stats.canBump : false)}
          onClick={() => run(() => bumpListing(listing.id), "Đã đẩy tin lên đầu.")}
        >
          Đẩy tin
        </Button>
        <Button
          variant="outline"
          disabled={busy || (stats ? !stats.canRenew : false)}
          onClick={() => run(() => renewListing(listing.id), "Đã gia hạn tin thêm 30 ngày.")}
        >
          Gia hạn
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={(event) => {
            setTrigger(event.currentTarget);
            setPrice(String(listing.price));
            setError("");
            setEditing(true);
          }}
        >
          Sửa giá
        </Button>
      </div>
      {stats && !stats.canBump && stats.nextBumpAt && (
        <p className="small muted">
          Có thể đẩy tin lại sau {when(stats.nextBumpAt)}.
        </p>
      )}
      {error && !editing && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {editing && (
        <Dialog title="Sửa giá" returnFocus={trigger} onClose={() => setEditing(false)}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void savePrice();
            }}
          >
            <h2>Sửa giá “{listing.name}”</h2>
            <p className="small muted">Giá hiện tại: {money(listing.price)}. Lịch sử giá được lưu lại.</p>
            <label className="field">
              Giá mới (₫)
              <input
                inputMode="numeric"
                autoComplete="off"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "price-error" : undefined}
              />
            </label>
            {error && (
              <p className="error" role="alert" id="price-error">
                {error}
              </p>
            )}
            <button className="button primary" disabled={busy}>
              {busy ? "Đang lưu…" : "Lưu giá mới"}
            </button>
            <button type="button" className="button secondary" disabled={busy} onClick={() => setEditing(false)}>
              Hủy
            </button>
          </form>
        </Dialog>
      )}
    </div>
  );
}
