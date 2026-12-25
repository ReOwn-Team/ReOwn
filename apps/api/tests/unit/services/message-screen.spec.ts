import { validateMessage } from "../../../src/marketplace/message-screen";

describe("bounded marketplace message screening", () => {
    it.each([
        "Gọi ٠٩٠١٢٣٤٥٦٧", "۰۹۰۱۲۳۴۵۶۷", "０９０１２３４５６７",
        "090\u200b123\u20604567", "z\u200ca\u200dl\u200bo", "name\u200b@example.com",
        "số\u200b tài khoản", "090.123.4567",
    ])("rejects contact or payment details with obfuscation: %s", (text) => {
        expect(() => validateMessage(text)).toThrow();
    });
    it.each(["Ngày 03/12/2026", "2026-12-03", "Hẹn ngày 1.2.2025", "12 tháng bảo hành, giá 1.000.000 đồng", "model 1234, năm 2026"])("allows ordinary non-contact text: %s", (text) => {
        expect(() => validateMessage(text)).not.toThrow();
    });
    it("screens contiguous same-sender fragments without joining unrelated prose", () => {
        expect(() => validateMessage("٤٥٦٧", ["٠٩٠", "١٢٣"])).toThrow();
        expect(() => validateMessage("4567", ["mẫu 090", "giá 123"])).not.toThrow();
        expect(() => validateMessage("2026-12-03", ["còn hàng"])).not.toThrow();
    });
});
