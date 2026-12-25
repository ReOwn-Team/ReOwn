import { z } from "zod";

/** Vietnamese mobile/landline: +84 or 0 followed by 9-10 digits (spaces ignored). */
export const VN_PHONE = /^(?:\+84|0)\d{9,10}$/;
export const MAX_ADDRESSES_PER_USER = 10;

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

const phone = z
    .string()
    .trim()
    .transform((value) => value.replace(/[\s.-]/g, ""))
    .refine((value) => VN_PHONE.test(value), "Invalid Vietnamese phone number");

const fields = {
    label: text(1, 50).nullable().optional(),
    recipientName: text(1, 200),
    phone,
    province: text(1, 100),
    district: text(1, 100),
    ward: text(1, 100),
    line1: text(3, 255),
    isDefault: z.boolean().optional(),
};

export const createAddressSchema = z.object(fields).strict();
export type CreateAddressInput = z.infer<typeof createAddressSchema>;

export const updateAddressSchema = z
    .object(fields)
    .partial()
    .strict()
    .refine(
        (value) => Object.keys(value).length > 0,
        "At least one field is required",
    );
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;
