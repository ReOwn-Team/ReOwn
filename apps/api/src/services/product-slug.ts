/** `ten-tin-<shortid>`: accent-stripped title plus the first 8 hex chars of the id (matches the migration backfill). */
export function makeProductSlug(title: string, id: string): string {
    const base = title
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 200);
    return `${base || "tin"}-${id.replace(/-/g, "").slice(0, 8)}`;
}
