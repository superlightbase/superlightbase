package auth

import (
	"testing"
	"time"
)

func TestTOTPStep(t *testing.T) {
	// RFC 6238 Appendix B, SHA-1 vector truncated to six digits.
	const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	for _, stamp := range []int64{29, 59, 89} {
		if matchingStep(secret, "287082", time.Unix(stamp, 0), -1) != 1 {
			t.Fatal("valid code rejected")
		}
	}
	if matchingStep(secret, "287082", time.Unix(59, 0), 1) != -1 || matchingStep(secret, "287082", time.Unix(90, 0), -1) != -1 {
		t.Fatal("replay or stale step")
	}
}
