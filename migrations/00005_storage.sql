-- +goose Up
CREATE SCHEMA slb_storage;
REVOKE ALL ON SCHEMA slb_storage FROM PUBLIC;

CREATE TABLE slb_storage.buckets (
    name text PRIMARY KEY CHECK (name ~ '^[a-z][a-z0-9_-]{0,62}$'),
    access text NOT NULL DEFAULT 'private' CHECK (access IN ('private','read','upload')),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE slb_storage.files (
    id text PRIMARY KEY CHECK (id ~ '^[A-Z2-7]{26}$'),
    bucket text NOT NULL REFERENCES slb_storage.buckets(name),
    name text NOT NULL CHECK (octet_length(name) BETWEEN 1 AND 255),
    size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 8388608),
    sha256 text NOT NULL,
    restricted boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (bucket, name)
);
CREATE INDEX storage_files_listing ON slb_storage.files(bucket, created_at DESC, id);
REVOKE ALL ON ALL TABLES IN SCHEMA slb_storage FROM PUBLIC;
