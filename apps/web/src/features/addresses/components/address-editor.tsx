"use client";
import { useState, type FormEvent } from "react";
import type { Address } from "@/mocks/data";
import { useMock } from "@/mocks/store";
import { Dialog } from "@/components/ui/dialog";
import { useAddresses } from "@/lib/addresses/store";
import { toDisplayAddress, type AddressInput } from "@/lib/addresses/client";
import { ApiRequestError } from "@/lib/api/json-request";

const PHONE = /^(?:\+84|0)\d{9,10}$/;
const LABELS = ["Nhà riêng", "Ký túc xá", "Nơi làm việc", "Khác"];

export function AddressEditor({
  initial,
  temporary = false,
  onClose,
  onSave,
}: {
  initial?: Address;
  temporary?: boolean;
  onClose: () => void;
  onSave?: (address: Address) => void;
}) {
  const { user, notify } = useMock();
  const book = useAddresses(user?.id ?? null);
  // The structured record comes from the address book; `initial` is the flat view.
  const record = initial
    ? book.addresses.find((address) => address.id === initial.id)
    : undefined;
  const [name, setName] = useState(record?.recipientName ?? initial?.name ?? "");
  const [phone, setPhone] = useState(record?.phone ?? initial?.phone ?? "");
  const [province, setProvince] = useState(record?.province ?? "");
  const [district, setDistrict] = useState(record?.district ?? "");
  const [ward, setWard] = useState(record?.ward ?? "");
  const [line1, setLine1] = useState(record?.line1 ?? "");
  const [label, setLabel] = useState(record?.label ?? initial?.label ?? LABELS[0]);
  const [isDefault, setIsDefault] = useState(initial?.isDefault ?? false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Nhập tên người nhận.";
    if (!PHONE.test(phone.replace(/[\s.-]/g, "")))
      next.phone = "Nhập số điện thoại Việt Nam hợp lệ.";
    if (!province.trim()) next.province = "Nhập tỉnh hoặc thành phố.";
    if (!district.trim()) next.district = "Nhập quận hoặc huyện.";
    if (!ward.trim()) next.ward = "Nhập phường hoặc xã.";
    if (line1.trim().length < 3) next.line1 = "Nhập số nhà và tên đường.";
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length) {
      const first = Object.keys(next)[0];
      (form.elements.namedItem(first) as HTMLElement)?.focus();
      return;
    }
    const input: AddressInput = {
      label,
      recipientName: name.trim(),
      phone: phone.replace(/[\s.-]/g, ""),
      province: province.trim(),
      district: district.trim(),
      ward: ward.trim(),
      line1: line1.trim(),
      ...(temporary ? {} : { isDefault }),
    };
    if (temporary) {
      // Used for this order only; never sent to the address book.
      onSave?.(
        toDisplayAddress({
          ...input,
          id: `temp-${crypto.randomUUID()}`,
          isDefault: false,
        }),
      );
      notify("Đã dùng thông tin riêng cho đơn này.");
      onClose();
      return;
    }
    setBusy(true);
    try {
      const saved = initial
        ? await book.update(initial.id, input)
        : await book.create(input);
      notify("Đã lưu thông tin người nhận.");
      onSave?.(toDisplayAddress(saved));
      onClose();
    } catch (error) {
      setFormError(
        error instanceof ApiRequestError
          ? error.message
          : "Chưa lưu được địa chỉ. Hãy thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }
  const title = temporary
    ? "Chỉ dùng cho đơn này"
    : initial
      ? "Sửa người nhận"
      : "Thêm người nhận";
  const fields = [
    { id: "name", label: "Họ và tên người nhận", value: name, set: setName, auto: "name" },
    { id: "phone", label: "Số điện thoại", value: phone, set: setPhone, auto: "tel" },
    { id: "province", label: "Tỉnh / Thành phố", value: province, set: setProvince, auto: "address-level1" },
    { id: "district", label: "Quận / Huyện", value: district, set: setDistrict, auto: "address-level2" },
    { id: "ward", label: "Phường / Xã", value: ward, set: setWard, auto: "address-level3" },
    { id: "line1", label: "Số nhà, tên đường", value: line1, set: setLine1, auto: "address-line1" },
  ];
  return (
    <Dialog title={title} onClose={onClose}>
      <form className="stack" noValidate onSubmit={submit} aria-busy={busy}>
        <h2>{title}</h2>
        <p className="small muted">
          {temporary
            ? "Thông tin này không được thêm vào sổ địa chỉ."
            : "Thông tin giúp người bán liên hệ và giao món đồ cho bạn."}
        </p>
        {fields.map((field) => (
          <div className="field" key={field.id}>
            <label htmlFor={`addr-${field.id}`}>{field.label}</label>
            <input
              id={`addr-${field.id}`}
              name={field.id}
              autoComplete={field.auto}
              inputMode={field.id === "phone" ? "tel" : "text"}
              value={field.value}
              onChange={(e) => field.set(e.target.value)}
              aria-invalid={!!errors[field.id]}
              aria-describedby={
                errors[field.id] ? `addr-${field.id}-error` : undefined
              }
            />
            {errors[field.id] && (
              <p className="error" id={`addr-${field.id}-error`} role="alert">
                {errors[field.id]}
              </p>
            )}
          </div>
        ))}
        <div className="field">
          <label htmlFor="addr-label">Nhãn địa chỉ</label>
          <select
            id="addr-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          >
            {LABELS.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </div>
        {!temporary && (
          <label className="choice">
            <input
              type="checkbox"
              checked={isDefault}
              disabled={initial?.isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            Đặt làm mặc định
          </label>
        )}
        {formError && (
          <p className="error" role="alert">
            {formError}
          </p>
        )}
        <div className="action-row">
          <button className="button secondary" type="button" onClick={onClose}>
            Hủy
          </button>
          <button className="button primary" type="submit" disabled={busy}>
            {busy
              ? "Đang lưu…"
              : temporary
                ? "Dùng cho đơn này"
                : "Lưu người nhận"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
