-- +goose Up
CREATE TABLE slb_auth.webhooks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source text NOT NULL,
 target text NOT NULL,
 destination text NOT NULL,
 events text[] NOT NULL,
 fields text[] NOT NULL,
 enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source,target)
);
CREATE TABLE slb_auth.deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 hook uuid NOT NULL REFERENCES slb_auth.webhooks ON DELETE CASCADE,
 event text NOT NULL,
 payload jsonb,
 status text NOT NULL DEFAULT 'pending',
 attempts integer NOT NULL DEFAULT 0,
 result text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 due timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deliveries_due ON slb_auth.deliveries(due) WHERE status IN ('pending','retry','sending');
CREATE INDEX deliveries_hook ON slb_auth.deliveries(hook);
CREATE INDEX deliveries_recent ON slb_auth.deliveries(updated_at DESC);

-- +goose StatementBegin
CREATE FUNCTION slb_auth.queue_webhook() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
    columns_to_send text[];
    row_data jsonb;
    body jsonb;
    delivery_id uuid := gen_random_uuid();
BEGIN
    IF TG_TABLE_SCHEMA <> 'slb_api' THEN RETURN NULL; END IF;
    SELECT fields INTO columns_to_send FROM slb_auth.webhooks
      WHERE id=TG_ARGV[0]::uuid AND source=TG_TABLE_NAME AND enabled AND TG_OP=ANY(events)
      FOR KEY SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    row_data := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    SELECT jsonb_build_object('id',delivery_id,'table',TG_TABLE_NAME,'event',TG_OP,
      'timestamp',clock_timestamp(),'record',jsonb_object_agg(f,row_data->f))
      INTO body FROM unnest(columns_to_send) f;
    IF octet_length(body::text)>262144 THEN
        INSERT INTO slb_auth.deliveries(id,hook,event,status,result)
          VALUES(delivery_id,TG_ARGV[0]::uuid,TG_OP,'failed','payload_too_large');
    ELSE
        INSERT INTO slb_auth.deliveries(id,hook,event,payload)
          VALUES(delivery_id,TG_ARGV[0]::uuid,TG_OP,body);
    END IF;
    RETURN NULL;
END;
$$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION slb_auth.queue_webhook() FROM PUBLIC;
