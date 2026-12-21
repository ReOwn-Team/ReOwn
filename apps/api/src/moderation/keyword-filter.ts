import { normalizeText } from "./text-normalize";

/**
 * Returns the banned keywords (as given) found in `text`. Matching is case and
 * accent insensitive and aligned to word boundaries, so "ma tuy" does not match
 * inside a longer word.
 */
export function findBannedKeywords(
    text: string,
    keywords: readonly string[],
): string[] {
    const haystack = ` ${normalizeText(text)} `;
    const hits: string[] = [];
    for (const keyword of keywords) {
        const needle = normalizeText(keyword);
        if (needle && haystack.includes(` ${needle} `)) hits.push(keyword);
    }
    return hits;
}
