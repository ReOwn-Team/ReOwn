CREATE TABLE marketplace_offers (
    id UUID PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES products(id),
    buyer_id UUID NOT NULL REFERENCES users(id),
    seller_id UUID NOT NULL REFERENCES users(id),
    amount INTEGER NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
    purchase_version INTEGER NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (buyer_id <> seller_id)
);
CREATE INDEX marketplace_offers_buyer_idx ON marketplace_offers(buyer_id, created_at DESC);
CREATE INDEX marketplace_offers_seller_idx ON marketplace_offers(seller_id, created_at DESC);
CREATE INDEX marketplace_offers_product_idx ON marketplace_offers(product_id);
ALTER TABLE orders ADD COLUMN marketplace_offer_id UUID UNIQUE REFERENCES marketplace_offers(id);

CREATE TABLE marketplace_conversations (
    id UUID PRIMARY KEY,
    product_id UUID NOT NULL REFERENCES products(id),
    buyer_id UUID NOT NULL REFERENCES users(id),
    seller_id UUID NOT NULL REFERENCES users(id),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (product_id, buyer_id),
    CHECK (buyer_id <> seller_id)
);
CREATE INDEX marketplace_conversations_buyer_idx ON marketplace_conversations(buyer_id, created_at DESC);
CREATE INDEX marketplace_conversations_seller_idx ON marketplace_conversations(seller_id, created_at DESC);
CREATE TABLE marketplace_messages (
    id UUID PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES marketplace_conversations(id),
    sender_id UUID NOT NULL REFERENCES users(id),
    body VARCHAR(2000) NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX marketplace_messages_conversation_idx ON marketplace_messages(conversation_id, created_at, id);
CREATE INDEX marketplace_messages_sender_rate_idx ON marketplace_messages(sender_id, created_at DESC);

CREATE TABLE marketplace_shipments (
    order_id UUID PRIMARY KEY REFERENCES orders(id),
    carrier VARCHAR(100) NOT NULL,
    tracking_number VARCHAR(150) NOT NULL,
    status VARCHAR(16) NOT NULL CHECK (status IN ('shipped', 'delivered')),
    shipped_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at TIMESTAMP(3)
);

-- Deny direct access through PostgREST/ordinary roles; the trusted API database
-- role must own these tables or have BYPASSRLS. Authorization lives in the API.
ALTER TABLE marketplace_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketplace_shipments ENABLE ROW LEVEL SECURITY;
