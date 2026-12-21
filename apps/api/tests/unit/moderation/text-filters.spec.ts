import { findBannedKeywords } from "../../../src/moderation/keyword-filter";
import { detectScamSignals } from "../../../src/moderation/scam-detector";
import { normalizeText } from "../../../src/moderation/text-normalize";

// SAMPLE keywords for tests only: the real list is supplied by the project owner.
const SAMPLE = ["hàng mẫu cấm", "demo-cam"];

describe("normalizeText", () => {
    it("strips accents, case and punctuation", () => {
        expect(normalizeText("  Đồ  CŨ, Giá-Rẻ! ")).toBe("do cu gia re");
    });
});

describe("findBannedKeywords", () => {
    it("matches ignoring case and accents", () => {
        expect(findBannedKeywords("Bán HANG MAU CAM nè", SAMPLE)).toEqual([
            "hàng mẫu cấm",
        ]);
        expect(findBannedKeywords("Demo cam", SAMPLE)).toEqual(["demo-cam"]);
    });
    it("respects word boundaries", () => {
        expect(findBannedKeywords("xdemo-camx", SAMPLE)).toEqual([]);
        expect(findBannedKeywords("", SAMPLE)).toEqual([]);
    });
    it("ignores empty keywords", () => {
        expect(findBannedKeywords("abc", ["", "  "])).toEqual([]);
    });
});

describe("detectScamSignals", () => {
    it("flags external links", () => {
        expect(detectScamSignals("xem tại https://abc.xyz/x")).toContain(
            "external_link",
        );
        expect(detectScamSignals("vào www.shop-gia.com nhé")).toContain(
            "external_link",
        );
        expect(detectScamSignals("liên hệ shop.vn")).toContain("external_link");
    });
    it("flags bank account numbers with bank context", () => {
        expect(
            detectScamSignals("Chuyển khoản STK 0123456789 Vietcombank"),
        ).toContain("bank_account");
        expect(detectScamSignals("stk: 1903 4567 8901 2345")).toContain(
            "bank_account",
        );
    });
    it("does not flag a plain phone number or normal text", () => {
        expect(detectScamSignals("Gọi 0901234567 để xem máy")).toEqual([]);
        expect(detectScamSignals("Laptop dùng 2 năm, pin 90%")).toEqual([]);
    });
});
