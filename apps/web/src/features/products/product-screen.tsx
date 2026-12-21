"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    ArrowRight,
    ChevronRight,
    ClipboardCheck,
    Clock3,
    Info,
    ShoppingBag,
} from "lucide-react";
import type { Product } from "@/mocks/data";
import { useAuth } from "@/lib/auth/provider";
import { useBlockedIds } from "@/lib/moderation/blocks";
import { useMock } from "@/mocks/store";
import { getProduct } from "@/lib/products/client";
import { Button } from "@/components/primitives/button";
import { PricePreview } from "./components/price-preview";
import { ProductGallery } from "./components/product-gallery";
import { ProductInformation } from "./components/product-information";
import { ProductSeller } from "./components/product-seller";
import { ProductFulfillment } from "./components/product-fulfillment";
import { PurchaseDock } from "./components/purchase-dock";
import {
    BlockButton,
    ReportButton,
} from "@/features/moderation/report-block-actions";
import { StartChatButton } from "@/features/chat/start-chat-button";
import { SaveButton } from "@/features/saved/components/save-button";
import { ProductGrid } from "@/features/products/components/product-card";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadingScreen } from "@/components/ui/loading-screen";

export function ProductScreen({
    product,
    related = [],
    listingCount = null,
}: {
    product: Product;
    related?: Product[];
    listingCount?: number | null;
}) {
    const { markViewed } = useMock();
    const router = useRouter();
    const viewerId = useAuth().user?.id;
    const sold = Boolean(product.sold) || ("status" in product && product.status === "Đã bán");
    const hidden = "status" in product && product.status === "Đã ẩn";
    const pending =
        "reviewStatus" in product && product.reviewStatus === "pending";
    const awaitingSellerConfirmation =
        "reviewStatus" in product &&
        product.reviewStatus === "seller_confirmation";
    const own = Boolean(viewerId && product.sellerId === viewerId);
    const blockedSeller = useBlockedIds().has(product.sellerId ?? "");
    // Only real, public listings can be ordered (cash, meetup). The API is the
    // final judge (reserved, blocked, own listing); this only hides dead ends.
    const canOrder =
        Boolean(product.live) &&
        !own &&
        !blockedSeller &&
        !sold &&
        !hidden &&
        !pending &&
        !awaitingSellerConfirmation;
    useEffect(() => {
        markViewed(product.id);
    }, [product.id, markViewed]);
    function order() {
        router.push(`/checkout?${new URLSearchParams({ product: product.id })}`);
    }
    return (
        <div className="container page product-page">
            <nav className="product-breadcrumb" aria-label="Đường dẫn">
                <Link href="/">Trang chủ</Link>
                <ChevronRight aria-hidden="true" />
                <Link
                    href={`/browse?category=${encodeURIComponent(product.category)}`}
                >
                    {product.category}
                </Link>
                <ChevronRight aria-hidden="true" />
                <span aria-current="page">{product.name}</span>
            </nav>
            <div className="product-overview">
                <ProductGallery product={product} />
                <section
                    className="product-purchase"
                    aria-labelledby="product-title"
                >
                    <div className="product-heading-meta">
                        <Link
                            href={`/browse?category=${encodeURIComponent(product.category)}`}
                        >
                            {product.category}
                        </Link>
                    </div>
                    <h1 id="product-title">{product.name}</h1>
                    <PricePreview price={product.price} />
                    {(sold ||
                        hidden ||
                        pending ||
                        awaitingSellerConfirmation) && (
                        <p className="product-availability">
                            {sold
                                ? "Sản phẩm đã được bán."
                                : hidden
                                  ? "Tin đăng hiện đang ẩn."
                                  : awaitingSellerConfirmation
                                    ? "Tin đăng đang chờ người bán xác nhận."
                                    : "Tin đăng đang chờ xét duyệt."}
                        </p>
                    )}
                    <dl className="product-buying-facts">
                        <div>
                            <dt>
                                <ClipboardCheck aria-hidden="true" />
                                Tình trạng
                            </dt>
                            <dd>
                                <span className="product-condition-label">
                                    {product.condition}
                                </span>
                            </dd>
                        </div>
                        {product.defects.trim() && (
                            <div>
                                <dt>
                                    <Info aria-hidden="true" />
                                    Cần lưu ý
                                </dt>
                                <dd>
                                    <p className="product-defects-summary">
                                        {product.defects}
                                    </p>
                                    <a
                                        href="#tinh-trang"
                                        className="product-facts-more"
                                    >
                                        Xem tình trạng
                                        <ChevronRight aria-hidden="true" />
                                    </a>
                                </dd>
                            </div>
                        )}
                        {product.posted && (
                            <div>
                                <dt>
                                    <Clock3 aria-hidden="true" />
                                    Đăng bán
                                </dt>
                                <dd>{product.posted}</dd>
                            </div>
                        )}
                    </dl>
                    <ProductFulfillment product={product} />
                    <div className="product-actions">
                        <Button
                            className="product-order-button"
                            variant="outline"
                            size="lg"
                            type="button"
                            disabled={!canOrder}
                            onClick={order}
                        >
                            <ShoppingBag
                                aria-hidden="true"
                                data-icon="inline-start"
                            />
                            {sold
                                ? "Sản phẩm đã bán"
                                : hidden
                                  ? "Tin đăng đang ẩn"
                                  : awaitingSellerConfirmation
                                    ? "Chờ người bán xác nhận"
                                    : own
                                      ? "Tin đăng của bạn"
                                      : blockedSeller
                                        ? "Bạn đã chặn người bán này"
                                        : "Đặt hàng"}
                        </Button>
                        <SaveButton
                            id={product.id}
                            preview={{ name: product.name, image: product.image }}
                        />
                    </div>
                    {product.live && (
                        <div className="product-secondary-actions">
                            {product.sellerId && !sold && !hidden && (
                                <StartChatButton
                                    productId={product.id}
                                    counterpartId={product.sellerId}
                                    label="Nhắn người bán"
                                />
                            )}
                            <ReportButton
                                targetType="product"
                                targetId={product.id}
                                ownerId={product.sellerId}
                                label="Báo cáo tin"
                            />
                            {product.sellerId && (
                                <BlockButton userId={product.sellerId} />
                            )}
                        </div>
                    )}
                    <p className="product-checkout-note">
                        Hiện chỉ hỗ trợ thanh toán tiền mặt khi gặp trực tiếp.
                        Ví điện tử, chuyển khoản, trả góp và giao hàng vận
                        chuyển đang phát triển.
                    </p>
                </section>
                <ProductSeller product={product} listingCount={listingCount} />
                <ProductInformation product={product} />
            </div>
            {related.length > 0 && (
                <section
                    className="product-related"
                    aria-labelledby="product-related-title"
                >
                    <div className="section-heading">
                        <div>
                            <h2 id="product-related-title">
                                Có thể bạn cũng thích
                            </h2>
                            <p>Thêm vài món đồ để bạn lựa chọn.</p>
                        </div>
                        <Link
                            className="product-inline-link"
                            href={`/browse?category=${encodeURIComponent(product.category)}`}
                        >
                            Xem thêm
                            <ArrowRight aria-hidden="true" />
                        </Link>
                    </div>
                    <ProductGrid items={related} />
                </section>
            )}
            {canOrder && (
                <PurchaseDock price={product.price} onContinue={order} />
            )}
        </div>
    );
}

/** Owner preview for a listing that is not public yet (pending, hidden, rejected). */
export function ProductRoute({ id }: { id: string }) {
    const { ready } = useMock();
    const auth = useAuth();
    const viewerId = auth.user?.id;
    const [state, setState] = useState<{
        key: string;
        product: Product | null;
        error: string;
    }>({ key: "", product: null, error: "" });
    const loadKey = `${id}:${viewerId ?? ""}`;
    useEffect(() => {
        let active = true;
        (viewerId ? getProduct(id, true) : Promise.reject(new Error("")))
            .then((product) => {
                if (active) setState({ key: loadKey, product, error: "" });
            })
            .catch((error: Error) => {
                if (active)
                    setState({ key: loadKey, product: null, error: error.message });
            });
        return () => {
            active = false;
        };
    }, [id, viewerId, loadKey]);
    if (!ready || auth.status === "checking" || state.key !== loadKey)
        return <LoadingScreen variant="detail" />;
    if (!state.product)
        return (
            <div className="container page">
                <EmptyState title="Không tìm thấy sản phẩm">
                    {state.error || "Sản phẩm không còn hiển thị."}
                </EmptyState>
            </div>
        );
    return <ProductScreen key={id} product={state.product} />;
}
