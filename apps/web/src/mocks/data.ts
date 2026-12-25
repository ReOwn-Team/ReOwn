export type Product = {
    live?: boolean;
    sellerId?: string;
    /** ISO date the seller joined ReOwn (public detail only). */
    sellerSince?: string;
    slug?: string;
    imageCount?: number;
    id: string;
    name: string;
    price: number;
    image: string;
    category: string;
    condition: string;
    seller: string;
    rating: string;
    posted: string;
    description: string;
    defects: string;
    location: string;
    images?: string[];
    sold?: boolean;
    deliveryModes?: Array<"shipping" | "meetup">;
};
export const categories = [
    "Tất cả",
    "Laptop",
    "Điện thoại",
    "Phụ kiện",
    "Sách",
    "Đồ dùng",
    "Sở thích",
];
export const money = (value: number) =>
    new Intl.NumberFormat("vi-VN").format(value) + "₫";
export type Address = {
    id: string;
    name: string;
    phone: string;
    detail: string;
    label: string;
    isDefault: boolean;
};
export type Listing = Product & {
    productId: string;
    status:
        | "Đang hiển thị"
        | "Đã ẩn"
        | "Đã bán"
        | "Chờ duyệt"
        | "Chờ xác nhận"
        | "Bị từ chối";
    reviewStatus?:
        | "not_required"
        | "pending"
        | "seller_confirmation"
        | "approved"
        | "rejected";
    rejectionReason?: string | null;
    revision?: number;
};
export type ListingDraft = {
    title: string;
    category: string;
    price: string;
    condition: string;
    description: string;
    defects: string;
    location: string;
    shipping: boolean;
    meetup: boolean;
    images: string[];
};
export const emptyDraft: ListingDraft = {
    title: "",
    category: "Laptop",
    price: "",
    condition: "Dùng tốt",
    description: "",
    defects: "",
    location: "TP. Hồ Chí Minh",
    shipping: true,
    meetup: true,
    images: [],
};
