export const money = (value: number) =>
    new Intl.NumberFormat("vi-VN").format(value) + "₫";

/**
 * Wall-clock "now" that Cache Components accepts while prerendering: Date.now()
 * aborts the ISR render of "/" ("unstable value Date.now()"), the performance
 * clock does not. Labels are only as fresh as the page's revalidate window.
 */
export const renderNow = () => performance.timeOrigin + performance.now();

/** "12 phút trước" style label; computed on the server so SSR and client agree. */
export function timeAgo(iso: string | null, now = renderNow()): string {
    if (!iso) return "";
    const time = Date.parse(iso);
    if (Number.isNaN(time)) return "";
    const minutes = Math.max(0, Math.floor((now - time) / 60000));
    if (minutes < 1) return "Vừa xong";
    if (minutes < 60) return `${minutes} phút trước`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} giờ trước`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days} ngày trước`;
    return new Date(time).toLocaleDateString("vi-VN");
}
