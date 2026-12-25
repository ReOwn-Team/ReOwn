export const deliveryName = (delivery: "shipping" | "meetup") =>
  delivery === "shipping" ? "Giao hàng" : "Gặp trực tiếp";
export const paymentName = () => "Tiền mặt khi gặp";

/** Payment options shown to the buyer. Only cash is live; the rest are "in development". */
export const PAYMENT_OPTIONS = [
  { id: "cash", label: "Tiền mặt khi gặp", hint: "Thanh toán trực tiếp khi nhận hàng", live: true },
  { id: "vnpay", label: "VNPay", hint: "", live: false },
  { id: "momo", label: "MoMo", hint: "", live: false },
  { id: "zalopay", label: "ZaloPay", hint: "", live: false },
  { id: "bank", label: "Chuyển khoản ngân hàng", hint: "", live: false },
  { id: "installment", label: "Trả góp", hint: "", live: false },
] as const;
export const IN_DEVELOPMENT = "Tính năng này đang phát triển.";
