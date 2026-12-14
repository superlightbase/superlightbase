package storage

import (
	"context"
	"testing"
)

func TestS3Config(t *testing.T) {
	t.Setenv("SLB_S3_PROVIDER", "compatible")
	t.Setenv("SLB_STORAGE_BACKEND", "local")
	if r, err := configure(); r != nil || err != nil {
		t.Fatal("expected local default")
	}
	t.Setenv("SLB_STORAGE_BACKEND", "s3")
	t.Setenv("SLB_S3_CA_FILE", "")
	t.Setenv("SLB_S3_BUCKET", "test-bucket")
	t.Setenv("SLB_S3_REGION", "us-east-1")
	t.Setenv("SLB_S3_ACCESS_KEY_ID", "test")
	t.Setenv("SLB_S3_SECRET_ACCESS_KEY", "test")
	for _, endpoint := range []string{"", "http://localhost", "https://user@localhost", "https://localhost/path", "https://localhost?query"} {
		t.Setenv("SLB_S3_ENDPOINT", endpoint)
		if _, err := configure(); err == nil {
			t.Fatal("accepted invalid endpoint", endpoint)
		}
	}
	t.Setenv("SLB_S3_ENDPOINT", "https://localhost:9297")
	first, err := configure()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("SLB_S3_BUCKET", "another-bucket")
	second, err := configure()
	if err != nil {
		t.Fatal(err)
	}
	if first.target == second.target {
		t.Fatal("targets must differ")
	}
	store := Store{remote: second}
	if err = store.removeRemote(context.Background(), first.target, "unused"); err != unavailable {
		t.Fatal("cross-target delete")
	}
	t.Setenv("SLB_S3_SECRET_ACCESS_KEY", "")
	if _, err = configure(); err == nil {
		t.Fatal("missing credentials accepted")
	}
}

func TestProviderPresets(t *testing.T) {
	t.Setenv("SLB_STORAGE_BACKEND", "s3")
	t.Setenv("SLB_S3_ACCESS_KEY_ID", "test")
	t.Setenv("SLB_S3_SECRET_ACCESS_KEY", "test")
	t.Setenv("SLB_S3_REGION", "us-east-1")
	t.Setenv("SLB_S3_BUCKET", "test-bucket")
	t.Setenv("SLB_S3_CA_FILE", "")
	t.Setenv("SLB_S3_ENDPOINT", "https://localhost:9000")
	t.Setenv("SLB_R2_ACCOUNT_ID", "0123456789abcdef0123456789abcdef")
	for provider, endpoint := range map[string]string{"aws": "https://s3.us-east-1.amazonaws.com", "r2": "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com", "minio": "https://localhost:9000"} {
		t.Setenv("SLB_S3_PROVIDER", provider)
		r, err := configure()
		if err != nil {
			t.Fatal(err)
		}
		opts := r.client.Options()
		if *opts.BaseEndpoint != endpoint || provider == "r2" && opts.Region != "auto" {
			t.Fatal(provider)
		}
	}
}
