package catalog

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Run only against a disposable database initialized with all migrations.
func TestCharacterPresenceFilterDatabase(t *testing.T) {
	dsn := os.Getenv("OCMS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires disposable OCMS_TEST_DATABASE_URL")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	var owner string
	if err := db.QueryRow(ctx, `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES('character-filter-test',gen_random_uuid()::text) RETURNING id`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	ids := []string{}
	defer func() {
		exec(`DELETE FROM catalog.asset_favorites WHERE asset_id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.asset_characters WHERE asset_id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.asset_originals WHERE asset_id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.assets WHERE id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.principals WHERE id=$1`, owner)
	}()
	newAsset := func(filename string) string {
		t.Helper()
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type) VALUES($1,$2,'image/png') RETURNING id`, owner, filename).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
		exec(`INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES($1,gen_random_uuid())`, id)
		return id
	}
	withCharacters := newAsset("with.png")
	withoutCharacters := newAsset("without.png")
	exec(`INSERT INTO catalog.asset_characters(asset_id,name,position) VALUES($1,'hero',0)`, withCharacters)
	exec(`INSERT INTO catalog.asset_favorites(principal_id,asset_id) VALUES($1,$2),($1,$3)`, owner, withCharacters, withoutCharacters)

	token := strings.Repeat("c", 32)
	t.Setenv("INTERNAL_TOKEN", token)
	server := httptest.NewServer((&Service{DB: db}).Handler())
	defer server.Close()
	call := func(path string, status int) []Asset {
		t.Helper()
		req, _ := http.NewRequest("GET", server.URL+path, nil)
		req.Header.Set("X-Service-Token", token)
		req.Header.Set("X-Principal", owner)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != status {
			t.Fatalf("GET %s: got %d want %d", path, res.StatusCode, status)
		}
		if status != 200 {
			return nil
		}
		var out struct {
			Assets []Asset
		}
		if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
		return out.Assets
	}
	idsOf := func(assets []Asset) []string {
		out := make([]string, 0, len(assets))
		for _, asset := range assets {
			out = append(out, asset.ID)
		}
		return out
	}
	equal := func(label string, got []string, want ...string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s: got %v, want %v", label, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("%s: got %v, want %v", label, got, want)
			}
		}
	}
	equal("with", idsOf(call("/api/v1/assets?has_character=true", 200)), withCharacters)
	equal("without", idsOf(call("/api/v1/assets?has_character=false", 200)), withoutCharacters)
	equal("both", idsOf(call("/api/v1/assets?has_character=true,false", 200)), withCharacters, withoutCharacters)
	equal("none", idsOf(call("/api/v1/assets?has_character=", 200)))
	equal("favorites with", idsOf(call("/api/v1/assets?favorites=true&has_character=true", 200)), withCharacters)
	equal("favorites without", idsOf(call("/api/v1/assets?favorites=true&has_character=false", 200)), withoutCharacters)
	call("/api/v1/assets?has_character=invalid", 400)
}
