CREATE ROLE cashier LOGIN;
CREATE ROLE sale_writer NOLOGIN;
CREATE SCHEMA pos;
CREATE TABLE pos.products (
    project text NOT NULL,
    sku text NOT NULL,
    stock integer NOT NULL CHECK (stock >= 0),
    PRIMARY KEY (project, sku)
);
CREATE TABLE pos.sales (
    project text NOT NULL,
    receipt text NOT NULL,
    sku text NOT NULL,
    qty integer NOT NULL CHECK (qty > 0),
    PRIMARY KEY (project, receipt),
    FOREIGN KEY (project, sku) REFERENCES pos.products
);
INSERT INTO pos.products VALUES ('a','kopi',10), ('b','kopi',10), ('b','teh',7);
ALTER TABLE pos.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos.sales ENABLE ROW LEVEL SECURITY;
CREATE POLICY products_scope ON pos.products
    USING (project = current_setting('slb.project', true));
CREATE POLICY sales_scope ON pos.sales
    USING (project = current_setting('slb.project', true));

-- The caller supplies the verified project context for this transaction.
CREATE FUNCTION pos.sell(p_receipt text, p_sku text, p_qty integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    tenant text := current_setting('slb.project', true);
    previous pos.sales%ROWTYPE;
    available integer;
BEGIN
    IF nullif(tenant, '') IS NULL OR nullif(trim(p_receipt), '') IS NULL
       OR p_qty IS NULL OR p_qty <= 0 THEN
        RETURN 'invalid';
    END IF;
    SELECT stock INTO available FROM pos.products
        WHERE project = tenant AND sku = p_sku FOR UPDATE;
    IF NOT FOUND THEN RETURN 'missing'; END IF;

    SELECT * INTO previous FROM pos.sales
        WHERE project = tenant AND receipt = p_receipt;
    IF FOUND THEN
        IF previous.sku = p_sku AND previous.qty = p_qty THEN RETURN 'replay'; END IF;
        RETURN 'conflict';
    END IF;
    IF available < p_qty THEN RETURN 'sold_out'; END IF;
    INSERT INTO pos.sales VALUES (tenant, p_receipt, p_sku, p_qty)
        ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN 'conflict'; END IF;
    UPDATE pos.products SET stock = stock - p_qty
        WHERE project = tenant AND sku = p_sku;
    RETURN 'sold';
END;
$$;
GRANT USAGE ON SCHEMA pos TO cashier, sale_writer;
GRANT SELECT ON pos.products, pos.sales TO cashier;
GRANT SELECT, UPDATE(stock) ON pos.products TO sale_writer;
GRANT SELECT, INSERT ON pos.sales TO sale_writer;
ALTER FUNCTION pos.sell(text,text,integer) OWNER TO sale_writer;
REVOKE EXECUTE ON FUNCTION pos.sell(text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pos.sell(text,text,integer) TO cashier;
