/**
 * Decode a base64 data: URL without fetch(): the CSP connect-src does not
 * (and should not) allow data: URLs, so fetch(dataUrl) fails in production.
 */
export function dataUrlToBlob(url: string): Blob {
    const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(url);
    if (!match) throw new Error("Ảnh không hợp lệ.");
    const [, type, base64, data] = match;
    if (!base64) return new Blob([decodeURIComponent(data)], { type });
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type });
}
