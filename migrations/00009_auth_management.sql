-- +goose Up
ALTER TABLE slb_auth.users ADD COLUMN verified_at timestamptz;
CREATE TABLE slb_auth.settings (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 days integer NOT NULL DEFAULT 30 CHECK(days BETWEEN 1 AND 90),
 minutes integer NOT NULL DEFAULT 15 CHECK(minutes BETWEEN 5 AND 60),
 relay text NOT NULL DEFAULT '',
 sender text NOT NULL DEFAULT '',
 verification text NOT NULL DEFAULT 'Kode verifikasi email Anda adalah {{code}}. Berlaku 15 menit.',
 recovery text NOT NULL DEFAULT 'Kode reset kata sandi Anda adalah {{code}}. Berlaku 15 menit. Abaikan jika Anda tidak memintanya.'
);
INSERT INTO slb_auth.settings DEFAULT VALUES;
CREATE TABLE slb_auth.email_codes (
 user_id uuid NOT NULL REFERENCES slb_auth.users ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('verify','reset')),
 digest bytea NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,purpose)
);
CREATE TABLE slb_auth.login_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES slb_auth.users ON DELETE CASCADE,
 success boolean NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
