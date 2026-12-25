export type ConversationRow = { id: string; productId: string; buyerId: string; sellerId: string; createdAt: Date };
export type InboxRow = ConversationRow & { product: { name: string; image: string | null } | null };
export type MessageRow = { id: string; conversationId: string; senderId: string; body: string; createdAt: Date };
export type OrderSummaryRow = {
    id: string; orderCode: string; productId: string; buyerId: string; sellerId: string;
    productSnapshot: { title?: string }; totalPrice: number; status: string; fulfillmentMethod: number;
    confirmedAt: Date | null; shipmentStatus: string | null; simulated: boolean;
};
