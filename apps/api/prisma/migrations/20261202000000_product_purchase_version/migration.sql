-- Independent from review revision and timestamps: every listing mutation invalidates checkout.
ALTER TABLE "products" ADD COLUMN "purchase_version" INTEGER NOT NULL DEFAULT 0 CHECK ("purchase_version" >= 0);

CREATE FUNCTION bump_product_purchase_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.purchase_version := OLD.purchase_version + 1;
    RETURN NEW;
END;
$$;
CREATE TRIGGER products_purchase_version BEFORE UPDATE ON "products"
FOR EACH ROW EXECUTE FUNCTION bump_product_purchase_version();

-- Photo-only changes must also invalidate the version shown to buyers.
CREATE FUNCTION bump_product_version_for_image() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        UPDATE products SET purchase_version = purchase_version WHERE id = NEW.product_id;
    ELSIF TG_OP = 'DELETE' THEN
        UPDATE products SET purchase_version = purchase_version WHERE id = OLD.product_id;
    ELSE
        PERFORM id FROM products WHERE id IN (OLD.product_id, NEW.product_id) ORDER BY id FOR UPDATE;
        UPDATE products SET purchase_version = purchase_version WHERE id IN (OLD.product_id, NEW.product_id);
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER product_images_purchase_version AFTER INSERT OR UPDATE OR DELETE ON "product_images"
FOR EACH ROW EXECUTE FUNCTION bump_product_version_for_image();
