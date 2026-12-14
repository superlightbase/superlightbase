-- Optional synthetic catalog. Install once in a dedicated development database.
\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE slb_api.categories (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE
);
CREATE TABLE slb_api.products (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    category_id integer REFERENCES slb_api.categories,
    name text NOT NULL UNIQUE,
    stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0)
);
CREATE TABLE slb.sales (
    receipt text PRIMARY KEY CHECK (length(trim(receipt)) > 0),
    product_id integer NOT NULL REFERENCES slb_api.products,
    qty integer NOT NULL CHECK (qty > 0)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON slb_api.products, slb_api.categories TO slb_api_user;
GRANT USAGE ON SCHEMA slb TO slb_api_user;
GRANT SELECT, INSERT ON slb.sales TO slb_api_user;

CREATE FUNCTION slb_api.sell(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
    ref text := payload->>'receipt';
    product integer := (payload->>'product_id')::integer;
    amount integer := (payload->>'qty')::integer;
    previous slb.sales%ROWTYPE;
    remaining integer;
BEGIN
    IF nullif(trim(ref),'') IS NULL OR product IS NULL OR amount IS NULL OR amount <= 0 THEN
        RAISE EXCEPTION 'invalid sale' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(42,hashtext(ref));
    SELECT * INTO previous FROM slb.sales WHERE receipt=ref;
    IF FOUND THEN
        IF previous.product_id <> product OR previous.qty <> amount THEN
            RAISE EXCEPTION 'receipt conflict' USING ERRCODE='23505';
        END IF;
        RETURN jsonb_build_object('status','replay','receipt',ref);
    END IF;
    UPDATE slb_api.products SET stock=stock-amount
        WHERE id=product AND stock>=amount RETURNING stock INTO remaining;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('status','unavailable');
    END IF;
    INSERT INTO slb.sales VALUES (ref,product,amount);
    RETURN jsonb_build_object('status','sold','receipt',ref,'remaining',remaining);
END;
$$;
REVOKE EXECUTE ON FUNCTION slb_api.sell(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION slb_api.sell(jsonb) TO slb_api_user;
SELECT slb.enable_realtime('products');
SELECT slb.enable_realtime('categories');
COMMIT;
