-- The backend role must own these tables or have BYPASSRLS. Direct clients
-- have no access, even if permissive policies are added independently.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['orders', 'payments', 'installment_plans', 'installments', 'credit_wallets', 'credit_purchases', 'credit_repayments', 'simulated_seller_payouts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('CREATE POLICY backend_only_restrictive ON %I AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false)', table_name);
  END LOOP;
END $$;

CREATE INDEX marketplace_offers_pending_buyer_idx ON marketplace_offers (buyer_id, product_id, purchase_version) WHERE status = 'pending';
CREATE INDEX marketplace_messages_sender_conversation_recent_idx ON marketplace_messages (sender_id, conversation_id, created_at DESC, id DESC);
