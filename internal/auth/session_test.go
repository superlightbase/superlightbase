package auth

import (
	"context"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestRejectInvalidAccessBeforeSessionLookup(t *testing.T) {
	s := Service{secret: randomBytes(32)}
	for _, test := range []string{"expired", "no_expiry", "wrong_audience", "wrong_issuer", "wrong_algorithm"} {
		t.Run(test, func(t *testing.T) {
			claims := accessClaims{Session: "session", RegisteredClaims: jwt.RegisteredClaims{
				Issuer: issuer, Subject: "user", ID: "id", Audience: jwt.ClaimStrings{audience}, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Minute)),
			}}
			method := jwt.SigningMethodHS256
			switch test {
			case "expired":
				claims.ExpiresAt = jwt.NewNumericDate(time.Now().Add(-time.Minute))
			case "no_expiry":
				claims.ExpiresAt = nil
			case "wrong_audience":
				claims.Audience = jwt.ClaimStrings{"other"}
			case "wrong_issuer":
				claims.Issuer = "other"
			case "wrong_algorithm":
				method = jwt.SigningMethodHS384
			}
			token, err := jwt.NewWithClaims(method, claims).SignedString(s.secret)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.Verify(context.Background(), "Bearer "+token); !InvalidSession(err) {
				t.Fatal("expected invalid session")
			}
		})
	}
}
