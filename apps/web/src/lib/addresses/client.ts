import { jsonRequest } from "@/lib/api/json-request";
import type { Address } from "@/mocks/data";

export type SavedAddress = {
  id: string;
  label: string | null;
  recipientName: string;
  phone: string;
  province: string;
  district: string;
  ward: string;
  line1: string;
  isDefault: boolean;
};
export type AddressInput = Omit<SavedAddress, "id" | "isDefault"> & {
  isDefault?: boolean;
};

/** Flat view used by checkout and order screens. */
export function toDisplayAddress(address: SavedAddress): Address {
  return {
    id: address.id,
    name: address.recipientName,
    phone: address.phone,
    detail: [address.line1, address.ward, address.district, address.province]
      .filter(Boolean)
      .join(", "),
    label: address.label ?? "",
    isDefault: address.isDefault,
  };
}

export const listAddresses = async () =>
  (await jsonRequest<{ items: SavedAddress[] }>("/api/addresses")).items;
export const createAddress = (input: AddressInput) =>
  jsonRequest<SavedAddress>("/api/addresses", { method: "POST", body: input });
export const updateAddress = (id: string, input: Partial<AddressInput>) =>
  jsonRequest<SavedAddress>(`/api/addresses/${id}`, {
    method: "PATCH",
    body: input,
  });
export const setDefaultAddress = (id: string) =>
  jsonRequest<SavedAddress>(`/api/addresses/${id}/default`, { method: "POST" });
export const deleteAddress = (id: string) =>
  jsonRequest<void>(`/api/addresses/${id}`, { method: "DELETE" });
