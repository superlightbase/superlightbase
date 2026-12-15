package storage

import (
	"context"
	"os"
	"syscall"

	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// sameDirectory detects a replaced or inaccessible directory without creating
// probe files alongside user objects. It cannot guarantee the next write.
func (s *Store) sameDirectory() bool {
	path := s.root.Name()
	opened, err := s.root.Stat(".")
	if err != nil {
		return false
	}
	current, err := os.Stat(path)
	return err == nil && os.SameFile(opened, current)
}

func (s *Store) LocalReady() bool {
	path := s.root.Name()
	if !s.sameDirectory() || syscall.Access(path, 7) != nil {
		return false
	}
	var fs syscall.Statfs_t
	return syscall.Statfs(path, &fs) == nil && fs.Bavail > 0
}

func (s *Store) RemoteEnabled() bool { return s.remote != nil }

func (s *Store) HeadBucket(ctx context.Context) error {
	if s.remote == nil {
		return unavailable
	}
	_, err := s.remote.client.HeadBucket(ctx, &s3.HeadBucketInput{Bucket: &s.remote.bucket})
	return err
}
