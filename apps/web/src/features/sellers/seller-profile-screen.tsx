"use client";
import { useEffect, useState } from "react";
import { ShieldCheck, MapPin } from "lucide-react";
import { useMock } from "@/mocks/store";
import { ProductGrid } from "@/features/products/components/product-card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";
import { getUserReviews, type UserReviews } from "@/lib/orders/client";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function SellerProfileScreen({ name }: { name: string }) {
  const [tab, setTab] = useState("listings");
  const { catalog, ready } = useMock();
  const [data, setData] = useState<UserReviews | null>(null);
  const [failed, setFailed] = useState(false);
  // The route segment is a seller id (real users) or, for legacy links, a display name.
  const sellerId = uuid.test(name)
    ? name
    : catalog.find((p) => p.seller === name && p.sellerId)?.sellerId;
  useEffect(() => {
    if (!sellerId) return;
    let active = true;
    getUserReviews(sellerId)
      .then((value) => active && setData(value))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [sellerId]);
  if (!ready) return <LoadingScreen />;
  const displayName = data?.user.displayName ?? (uuid.test(name) ? "Người bán" : name);
  const all = catalog.filter((p) =>
    sellerId ? p.sellerId === sellerId : p.seller === name,
  );
  const listings = all.filter((p) => !p.sold);
  const reputation = data?.reputation;
  const reviews = data?.reviews ?? [];
  const rating = reputation?.averageRating
    ? `${reputation.averageRating.toLocaleString("vi-VN")} / 5 (${reputation.reviewCount} đánh giá)`
    : "Chưa có đánh giá";
  return (
    <div className="container page seller-page">
      <section className="panel seller-profile-header">
        <span className="seller-profile-avatar">
          {displayName
            .split(" ")
            .map((v) => v[0])
            .slice(-2)
            .join("")}
        </span>
        <div className="seller-profile-info">
          <h1>{displayName}</h1>
          <div className="seller-profile-facts">
            <strong>{rating}</strong>
            {reputation?.kycVerified && (
              <span className="verified-label">
                <ShieldCheck size={16} />
                Đã xác thực danh tính
              </span>
            )}
            {reputation?.badges.includes("top_rated") && (
              <span className="verified-label">Được đánh giá cao</span>
            )}
            {all[0]?.location && (
              <span>
                <MapPin size={16} />
                {all[0].location}
              </span>
            )}
          </div>
          {reputation && !reputation.reliable && reputation.reviewCount > 0 && (
            <p className="small muted">
              Mới có ít đánh giá, điểm trung bình chưa phản ánh đầy đủ.
            </p>
          )}
        </div>
        <div className="seller-profile-count">
          <b>{reputation?.reviewCount ?? 0}</b>
          <span>Đánh giá</span>
        </div>
      </section>
      <div className="tabs" role="group" aria-label="Trang người bán">
        <button
          aria-pressed={tab === "listings"}
          onClick={() => setTab("listings")}
        >
          Tin đang bán ({listings.length})
        </button>
        <button
          aria-pressed={tab === "reviews"}
          onClick={() => setTab("reviews")}
        >
          Đánh giá
        </button>
      </div>
      {tab === "listings" ? (
        listings.length ? (
          <ProductGrid items={listings} headingLevel={2} />
        ) : (
          <EmptyState title="Người bán chưa có tin nào">
            Quay lại sau để xem tin mới.
          </EmptyState>
        )
      ) : (
        <section className="stack" aria-label="Đánh giá người bán">
          {failed ? (
            <EmptyState title="Chưa tải được đánh giá">
              Vui lòng thử lại sau.
            </EmptyState>
          ) : reviews.length ? (
            reviews.map((review) => (
              <article key={review.id} className="panel">
                <div className="section-heading">
                  <strong>{review.reviewerName}</strong>
                  <time className="small muted" dateTime={review.createdAt}>
                    {new Date(review.createdAt).toLocaleDateString("vi-VN")}
                  </time>
                </div>
                <p
                  className="review-score"
                  aria-label={`${review.rating} trên 5 sao`}
                >
                  {"★".repeat(review.rating)}
                  {"☆".repeat(5 - review.rating)}
                </p>
                <p>{review.comment || "Không để lại nhận xét."}</p>
              </article>
            ))
          ) : (
            <EmptyState title="Chưa có nhận xét">
              Các đánh giá sau giao dịch sẽ xuất hiện tại đây.
            </EmptyState>
          )}
        </section>
      )}
    </div>
  );
}
