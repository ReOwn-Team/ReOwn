/**
 * Lowercases, strips Vietnamese diacritics and collapses every run of
 * non-alphanumeric characters into one space. Result is trimmed.
 */
export function normalizeText(input: string): string {
    return input
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/gi, "d")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}
