package catalog_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"ocms/internal/catalog"
)

// Run only against a disposable database initialized with all migrations.
func TestCharacterIconsDatabase(t *testing.T) {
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
	var owner, other string
	if err := db.QueryRow(ctx, `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES('icon-test',gen_random_uuid()::text) RETURNING id`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(ctx, `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES('icon-test',gen_random_uuid()::text) RETURNING id`).Scan(&other); err != nil {
		t.Fatal(err)
	}
	prefix := "icon-" + time.Now().Format("150405.000000000")
	names := []string{prefix + "-solo", prefix + "-multi", prefix + "-acl", prefix + "-keep"}
	ids := []string{}
	defer func() {
		exec(`DELETE FROM catalog.character_icons WHERE name=ANY($1)`, names)
		exec(`DELETE FROM catalog.grants WHERE asset_id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.asset_characters WHERE asset_id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.assets WHERE id=ANY($1::uuid[])`, ids)
		exec(`DELETE FROM catalog.principals WHERE id=ANY($1::uuid[])`, []string{owner, other})
	}()
	newAsset := func(principal, mime string, created time.Time, characters ...string) string {
		t.Helper()
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type,status,created_at) VALUES($1,$2,$3,'ready',$4) RETURNING id`, principal, prefix+"-"+mime, mime, created).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
		exec(`INSERT INTO catalog.asset_characters(asset_id,name,position) SELECT $1,name,n FROM unnest($2::text[]) WITH ORDINALITY c(name,n)`, id, characters)
		return id
	}
	solo := newAsset(owner, "image/png", time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC), names[0])
	newAsset(owner, "image/png", time.Date(2024, 2, 1, 0, 0, 0, 0, time.UTC), names[0], names[1])
	private := newAsset(other, "image/png", time.Date(2024, 3, 1, 0, 0, 0, 0, time.UTC), names[2])
	visible := newAsset(owner, "image/png", time.Date(2024, 3, 2, 0, 0, 0, 0, time.UTC), names[2])
	shared := newAsset(other, "image/png", time.Date(2024, 4, 1, 0, 0, 0, 0, time.UTC), names[0], names[1])
	keep := newAsset(owner, "image/png", time.Date(2024, 5, 1, 0, 0, 0, 0, time.UTC), names[3])
	// A video is not a representative image candidate.
	newAsset(owner, "video/mp4", time.Date(2024, 6, 1, 0, 0, 0, 0, time.UTC), names[0])
	exec(`INSERT INTO catalog.grants(asset_id,principal_id,permission) VALUES($1,$2,'read')`, shared, owner)

	token := strings.Repeat("s", 32)
	t.Setenv("INTERNAL_TOKEN", token)
	server := httptest.NewServer((&catalog.Service{DB: db}).Handler())
	defer server.Close()
	call := func(principal, path string, status int) []byte {
		t.Helper()
		req, _ := http.NewRequest("GET", server.URL+path, bytes.NewReader(nil))
		req.Header.Set("X-Service-Token", token)
		req.Header.Set("X-Principal", principal)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var body bytes.Buffer
		_, _ = body.ReadFrom(res.Body)
		if res.StatusCode != status {
			t.Fatalf("%s got %d: %s", path, res.StatusCode, body.String())
		}
		return body.Bytes()
	}
	type label struct {
		Name        string `json:"name"`
		AssetCount  int    `json:"asset_count"`
		IconAssetID string `json:"icon_asset_id"`
	}
	list := func(principal string) map[string]label {
		t.Helper()
		var result struct {
			Characters []label `json:"characters"`
		}
		if err := json.Unmarshal(call(principal, "/api/v1/characters?q="+prefix, 200), &result); err != nil {
			t.Fatal(err)
		}
		out := map[string]label{}
		for _, item := range result.Characters {
			out[item.Name] = item
		}
		return out
	}
	icon := func(principal, name string) string {
		t.Helper()
		var result struct {
			IconAssetID string `json:"icon_asset_id"`
		}
		if err := json.Unmarshal(call(principal, "/api/v1/characters/icon?name="+name, 200), &result); err != nil {
			t.Fatal(err)
		}
		return result.IconAssetID
	}

	items := list(owner)
	if items[names[0]].IconAssetID != solo {
		t.Fatalf("single-character image not preferred: %+v", items[names[0]])
	}
	if items[names[1]].IconAssetID != shared {
		t.Fatalf("newest multi-character fallback not used: %+v", items[names[1]])
	}
	if items[names[2]].IconAssetID != visible {
		t.Fatalf("private candidate leaked: %+v", items[names[2]])
	}
	if items[names[3]].IconAssetID != keep {
		t.Fatalf("keep character missing icon: %+v", items[names[3]])
	}
	if icon(owner, names[0]) != solo {
		t.Fatal("icon endpoint did not resolve the stored image")
	}
	// A stored icon that is no longer globally valid is repaired.
	exec(`UPDATE catalog.assets SET deleted_at=now() WHERE id=$1`, solo)
	items = list(owner)
	if items[names[0]].IconAssetID != shared {
		t.Fatalf("deleted icon not re-selected: %+v", items[names[0]])
	}
	// The viewer cannot read the globally stored icon, so a visible fallback
	// is used without overwriting the shared selection.
	exec(`INSERT INTO catalog.character_icons(name,asset_id) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET asset_id=EXCLUDED.asset_id`, names[2], private)
	items = list(owner)
	if items[names[2]].IconAssetID != visible {
		t.Fatalf("viewer fallback not used: %+v", items[names[2]])
	}
	if icon(owner, names[2]) != visible {
		t.Fatal("icon endpoint ignored viewer fallback")
	}
	var stored string
	if err := db.QueryRow(ctx, `SELECT asset_id::text FROM catalog.character_icons WHERE name=$1`, names[2]).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != private {
		t.Fatal("viewer fallback overwrote the shared selection")
	}
	if otherItems := list(other); otherItems[names[2]].IconAssetID != private {
		t.Fatalf("owner of the stored icon did not see it: %+v", otherItems[names[2]])
	}
	if icon(owner, prefix+"-missing") != "" {
		t.Fatal("missing character returned an icon")
	}
	call(owner, "/api/v1/characters/icon", 400)
	call(owner, "/api/v1/characters/icon?name=", 400)
}
