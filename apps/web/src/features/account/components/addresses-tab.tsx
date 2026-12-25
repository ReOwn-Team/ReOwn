"use client";
import { useState } from "react";

import { useMock } from "@/mocks/store";
import { Dialog } from "@/components/ui/dialog";
import { AddressEditor } from "@/features/addresses/components/address-editor";
import { AddressLines } from "@/features/addresses/components/address-lines";
import { useAddresses } from "@/lib/addresses/store";
import { toDisplayAddress } from "@/lib/addresses/client";
import { ApiRequestError } from "@/lib/api/json-request";
import type { Address } from "@/mocks/data";

export function AddressesTab() {
  const { user, notify } = useMock();
  const book = useAddresses(user?.id ?? null);
  const addresses = book.addresses.map(toDisplayAddress);
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  const [removing, setRemoving] = useState<Address | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function act(action: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      notify(done);
    } catch (failure) {
      setError(
        failure instanceof ApiRequestError
          ? failure.message
          : "Chưa thực hiện được. Hãy thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel stack" aria-busy={busy || book.status === "loading"}>
      <div className="section-heading">
        <h2>Địa chỉ nhận hàng</h2>
        <button
          className="button secondary"
          onClick={() => setEditing("new")}
          disabled={book.status !== "ready"}
        >
          Thêm địa chỉ
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {book.status === "error" ? (
        <p className="error" role="alert">
          Chưa tải được địa chỉ.{" "}
          <button className="plain-button" onClick={() => void book.reload()}>
            Thử lại
          </button>
        </p>
      ) : book.status !== "ready" ? (
        <p className="muted" role="status">
          Đang tải địa chỉ…
        </p>
      ) : addresses.length ? (
        addresses.map((address) => (
          <article className="address-card" key={address.id}>
            <AddressLines address={address} />
            <div className="action-row">
              {!address.isDefault && (
                <button
                  className="plain-button"
                  disabled={busy}
                  onClick={() =>
                    act(
                      () => book.setDefault(address.id),
                      "Đã đặt địa chỉ mặc định.",
                    )
                  }
                >
                  Đặt mặc định
                </button>
              )}
              <button
                className="plain-button"
                onClick={() => setEditing(address)}
              >
                Sửa
              </button>
              <button
                className="plain-button error"
                onClick={() => setRemoving(address)}
              >
                Xóa
              </button>
            </div>
          </article>
        ))
      ) : (
        <p className="muted">
          Chưa có địa chỉ nào. Thêm địa chỉ để thanh toán nhanh hơn.
        </p>
      )}
      {editing && (
        <AddressEditor
          initial={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {removing && (
        <Dialog title="Xóa địa chỉ" onClose={() => setRemoving(null)}>
          <div className="stack">
            <h2>Xóa địa chỉ {removing.label}?</h2>
            <AddressLines address={removing} />
            <button
              className="button danger"
              disabled={busy}
              onClick={async () => {
                const target = removing;
                await act(() => book.remove(target.id), "Đã xóa địa chỉ.");
                setRemoving(null);
              }}
            >
              Xóa địa chỉ
            </button>
            <button
              className="button secondary"
              onClick={() => setRemoving(null)}
            >
              Giữ lại
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
