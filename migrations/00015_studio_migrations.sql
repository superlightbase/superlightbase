-- +goose Up
CREATE TABLE slb_auth.schema_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL,
 operation text NOT NULL CHECK (operation IN ('create','add','rollback')),
 target text NOT NULL,
 column_name text,
 sql_text text NOT NULL,
 backup text NOT NULL,
 fingerprint text NOT NULL,
 reversible boolean NOT NULL,
 reverts bigint UNIQUE REFERENCES slb_auth.schema_history(id)
);
REVOKE ALL ON slb_auth.schema_history FROM PUBLIC;

-- +goose Down
DROP TABLE slb_auth.schema_history;
