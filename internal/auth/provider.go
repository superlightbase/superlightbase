package auth

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type provider struct {
	name, origin, clientID, secret   string
	authorize, token, profile, scope string
}

func configFor(name string) provider {
	p := provider{name: name}
	switch name {
	case "google":
		p.authorize = "https://accounts.google.com/o/oauth2/v2/auth"
		p.token = "https://oauth2.googleapis.com/token"
		p.profile = "https://openidconnect.googleapis.com/v1/userinfo"
		p.scope = "openid email"
	case "github":
		p.authorize = "https://github.com/login/oauth/authorize"
		p.token = "https://github.com/login/oauth/access_token"
		p.profile = "https://api.github.com/user"
		p.scope = "user:email"
	default:
		return provider{}
	}
	base, err := url.Parse(os.Getenv("SLB_OAUTH_ORIGIN"))
	if err == nil && base.Hostname() != "" && base.User == nil && base.RawQuery == "" && base.Fragment == "" && (base.Path == "" || base.Path == "/") && (base.Scheme == "https" || base.Scheme == "http" && (base.Hostname() == "localhost" || base.Hostname() == "127.0.0.1" || base.Hostname() == "::1")) {
		p.origin = base.Scheme + "://" + base.Host
	}
	prefix := "SLB_" + strings.ToUpper(name)
	p.clientID = os.Getenv(prefix + "_CLIENT_ID")
	p.secret = os.Getenv(prefix + "_CLIENT_SECRET")
	return p
}
func (p provider) ready() bool { return p.origin != "" && p.clientID != "" && p.secret != "" }
func (p provider) callback() string {
	if p.origin == "" {
		return ""
	}
	return p.origin + "/auth/v1/oauth/" + p.name + "/callback"
}
func (p provider) startURL(state, challenge string) string {
	return p.authorize + "?" + url.Values{
		"client_id": {p.clientID}, "redirect_uri": {p.callback()}, "scope": {p.scope}, "response_type": {"code"},
		"state": {state}, "code_challenge_method": {"S256"}, "code_challenge": {challenge},
	}.Encode()
}

func providerJSON(client *http.Client, req *http.Request, out any) error {
	req.Header.Set("Accept", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errors.New("provider unavailable")
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(out)
}

// Only server-selected HTTPS endpoints receive provider credentials. Do not
// follow redirects or retain the provider token beyond this exchange.
func (p provider) exchange(ctx context.Context, code, verifier string, transport http.RoundTripper) (string, string, error) {
	client := &http.Client{Transport: transport, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	form := url.Values{"client_id": {p.clientID}, "client_secret": {p.secret}, "redirect_uri": {p.callback()}, "grant_type": {"authorization_code"}, "code": {code}, "code_verifier": {verifier}}
	req, err := http.NewRequestWithContext(ctx, "POST", p.token, strings.NewReader(form.Encode()))
	if err != nil {
		return "", "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	var result struct {
		Token string `json:"access_token"`
		Error string `json:"error"`
	}
	if err = providerJSON(client, req, &result); err != nil || result.Error != "" || result.Token == "" {
		return "", "", unauthorized
	}
	get := func(path string, out any) error {
		r, err := http.NewRequestWithContext(ctx, "GET", path, nil)
		if err != nil {
			return err
		}
		r.Header.Set("Authorization", "Bearer "+result.Token)
		return providerJSON(client, r, out)
	}
	var data struct {
		Sub      string `json:"sub"`
		ID       int64  `json:"id"`
		Email    string `json:"email"`
		Verified bool   `json:"email_verified"`
	}
	if err = get(p.profile, &data); err != nil {
		return "", "", err
	}
	if p.name == "github" {
		if data.ID <= 0 {
			return "", "", unauthorized
		}
		data.Sub = strconv.FormatInt(data.ID, 10)
		data.Verified = false
		var emails []struct {
			Primary, Verified bool
			Email             string
		}
		if err = get(p.profile+"/emails?per_page=100", &emails); err != nil {
			return "", "", err
		}
		for _, row := range emails {
			if row.Primary && row.Verified {
				data.Email = row.Email
				data.Verified = true
				break
			}
		}
	}
	email := strings.ToLower(data.Email)
	if !data.Verified || data.Sub == "" || len(data.Sub) > 255 || !validAddress(email) {
		return "", "", unauthorized
	}
	return data.Sub, email, nil
}
