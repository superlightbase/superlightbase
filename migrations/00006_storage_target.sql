-- +goose Up
ALTER TABLE slb_storage.files ADD COLUMN target text NOT NULL DEFAULT 'local'
 CHECK (target = 'local' OR target ~ '^s3:[a-f0-9]{64}$');
