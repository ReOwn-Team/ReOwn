"use client";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { Product } from "@/mocks/data";
import { memberSinceLabel, type SellerProfileData } from "@/lib/products/public";
import {
  BlockButton,
  ReportButton,
} from "@/features/moderation/report-block-actions";
import { InfiniteProductGrid } from "@/features/products/components/infinite-product-grid";
import { EmptyState } from "@/components/ui/empty-state";

export function SellerProfileScreen({
  profile,
  query,
  initialItems,
  initialCursor,
}: {
  profile: SellerProfileData | null;
  query: string;
  initialItems: Product[];
  initialCursor: string | null;
}) {
  const [tab, setTab] = useState("listings");
  if (!profile)
    return (
      <div className="container page seller-page">
        <EmptyState title="Chưa tải được trang người bán">
          Máy chủ đang bận. Vui lòng thử lại sau ít phút.
        </EmptyState>
      </div>
    );
  const name = profile.displayName;
  const rating =
    profile.ratingCount > 0 && profile.ratingAverage
      ? `${String(profile.ratingAverage).replace(".", ",")} (${profile.ratingCount})`
      : "Chưa có đánh giá";
  return (
    <div className="container page seller-page">
      <section className="panel seller-profile-header">
        <span className="seller-profile-avatar">
          {name
            .split(/\s+/)
            .map((v) => v[0])
            .slice(-2)
            .join("")}
        </span>
        <div className="seller-profile-info">
          <h1>{name}</h1>
          <div className="seller-profile-facts">
            <strong>{rating}</strong>
            {profile.verified && (
              <span className="verified-label">
                <ShieldCheck size={16} />
                Đã xác thực danh tính
              </span>
            )}
            {profile.badges.includes("top_rated") && (
              <span className="verified-label">Được đánh giá cao</span>
            )}
            <span>Thành viên từ {memberSinceLabel(profile.memberSince)}</span>
          </div>
          {!profile.ratingReliable && profile.ratingCount > 0 && (
            <p className="small muted">
              Mới có ít đánh giá, điểm trung bình chưa phản ánh đầy đủ.
            </p>
          )}
          <div className="action-row">
            <ReportButton
              targetType="user"
              targetId={profile.id}
              label="Báo cáo người dùng"
            />
            <BlockButton userId={profile.id} />
          </div>
        </div>
        <div className="seller-profile-count">
          <b>{profile.soldCount}</b>
          <span>Món đã bán</span>
        </div>
      </section>
      <div className="tabs" role="group" aria-label="Trang người bán">
        <button
          aria-pressed={tab === "listings"}
          onClick={() => setTab("listings")}
        >
          Tin đang bán ({profile.activeListings})
        </button>
        <button
          aria-pressed={tab === "reviews"}
          onClick={() => setTab("reviews")}
        >
          Đánh giá ({profile.ratingCount})
        </button>
      </div>
      {tab === "listings" ? (
        initialItems.length ? (
          <InfiniteProductGrid
            initialItems={initialItems}
            initialCursor={initialCursor}
            query={query}
            headingLevel={2}
          />
        ) : (
          <EmptyState title="Người bán chưa có tin nào">
            Quay lại sau để xem tin mới.
          </EmptyState>
        )
      ) : (
        <section className="stack" aria-label="Đánh giá người bán">
          {profile.reviews.length ? (
            profile.reviews.map((review) => (
              <article key={review.id} className="panel">
                <div className="section-heading">
                  <strong>{review.author}</strong>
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
                <p>{review.comment || "Người mua không để lại nhận xét."}</p>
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
