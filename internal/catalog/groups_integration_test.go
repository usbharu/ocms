package catalog_test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"ocms/internal/catalog"
	"ocms/internal/contracts"
	"ocms/internal/search"
)

func TestGroupPreviewAssetsDatabase(t *testing.T) {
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
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	principal := func() string {
		t.Helper()
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES('group-preview-test',gen_random_uuid()::text) RETURNING id`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner, other := principal(), principal()
	defer func() {
		exec(`DELETE FROM catalog.assets WHERE owner_id=ANY($1::uuid[])`, []string{owner, other})
		exec(`DELETE FROM catalog.principals WHERE id=ANY($1::uuid[])`, []string{owner, other})
	}()
	token := strings.Repeat("p", 32)
	t.Setenv("INTERNAL_TOKEN", token)
	cat := httptest.NewServer((&catalog.Service{DB: db, MaxSize: 1024}).Handler())
	defer cat.Close()
	call := func(method, path string, body any, status int) []byte {
		t.Helper()
		data, _ := json.Marshal(body)
		req, _ := http.NewRequest(method, cat.URL+path, bytes.NewReader(data))
		req.Header.Set("X-Service-Token", token)
		req.Header.Set("X-Principal", owner)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var b bytes.Buffer
		b.ReadFrom(res.Body)
		if res.StatusCode != status {
			t.Fatalf("%s %s: got %d want %d (%s)", method, path, res.StatusCode, status, b.String())
		}
		return b.Bytes()
	}
	group := func(name string) string {
		var g catalog.Group
		json.Unmarshal(call("POST", "/api/v1/groups", map[string]any{"name": name}, 201), &g)
		return g.ID
	}
	g, empty := group("Cover"), group("Empty")
	asset := func(ownerID, mime string, ageSeconds int) string {
		t.Helper()
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type,status,created_at) VALUES($1,'preview',$2,'ready',now()-make_interval(secs => $3::double precision)) RETURNING id`, ownerID, mime, ageSeconds).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	save := func(id string, ids []string) {
		call("PUT", "/api/v1/assets/"+id+"/groups", map[string]any{"group_ids": ids}, 200)
	}
	images := make([]string, 11)
	for i := range images {
		images[i] = asset(owner, "image/png", i)
	}
	video := asset(owner, "video/mp4", -1)
	pdf := asset(owner, "application/pdf", -2)
	deleted := asset(owner, "image/png", -3)
	private := asset(other, "image/png", -4)
	_ = private
	for i := 0; i <= 8; i++ {
		save(images[i], []string{g})
	}
	save(images[9], []string{"default"})
	save(images[10], []string{g, "default"})
	save(video, []string{g})
	save(pdf, []string{g})
	save(deleted, []string{g})
	exec(`UPDATE catalog.assets SET deleted_at=now() WHERE id=$1`, deleted)

	raw := call("GET", "/api/v1/groups?include=previews", nil, 200)
	var body struct {
		Groups []map[string]json.RawMessage
	}
	json.Unmarshal(raw, &body)
	previews := map[string][]string{}
	for _, item := range body.Groups {
		var id string
		json.Unmarshal(item["group_id"], &id)
		if string(item["preview_asset_ids"]) == "null" {
			t.Fatalf("group %s returned null preview_asset_ids", id)
		}
		var ids []string
		json.Unmarshal(item["preview_asset_ids"], &ids)
		previews[id] = ids
	}
	want := map[string][]string{
		g:         images[:9],
		"default": {images[9], images[10]},
		"all":     images[:9],
		empty:     {},
	}
	for id, expected := range want {
		if !reflect.DeepEqual(previews[id], expected) {
			t.Fatalf("group %s previews: got %v want %v", id, previews[id], expected)
		}
	}
	if len(previews) != 4 {
		t.Fatalf("unexpected groups: %v", previews)
	}
	// The common picker request stays free of preview queries and returns empty arrays.
	raw = call("GET", "/api/v1/groups", nil, 200)
	var plain struct {
		Groups []catalog.Group `json:"groups"`
	}
	if err := json.Unmarshal(raw, &plain); err != nil || len(plain.Groups) != 4 {
		t.Fatalf("plain group list: %s (%v)", raw, err)
	}
	for _, item := range plain.Groups {
		if item.PreviewAssetIDs == nil || len(item.PreviewAssetIDs) != 0 {
			t.Fatalf("plain group %s previews: %v", item.ID, item.PreviewAssetIDs)
		}
	}
}

func TestGroupsDatabase(t *testing.T) {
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
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, q, args...); err != nil {
			t.Fatal(err)
		}
	}
	principal := func() string {
		t.Helper()
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES('groups-test',gen_random_uuid()::text) RETURNING id`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	owner, other := principal(), principal()
	blobs := []string{}
	defer func() {
		exec(`DELETE FROM catalog.outbox_events WHERE blob_id=ANY($1::uuid[])`, blobs)
		for _, table := range []string{"passages", "embeddings", "perceptual_hashes"} {
			exec(`DELETE FROM search.`+table+` WHERE blob_id=ANY($1::uuid[])`, blobs)
		}
		for _, q := range []string{
			`DELETE FROM catalog.upload_request_keys WHERE principal_id=ANY($1::uuid[])`,
			`DELETE FROM catalog.upload_sessions WHERE asset_id IN(SELECT id FROM catalog.assets WHERE owner_id=ANY($1::uuid[]))`,
			`DELETE FROM catalog.series_members WHERE series_id IN(SELECT id FROM catalog.assets WHERE owner_id=ANY($1::uuid[]))`,
			`DELETE FROM catalog.series WHERE asset_id IN(SELECT id FROM catalog.assets WHERE owner_id=ANY($1::uuid[]))`,
			`DELETE FROM catalog.asset_originals WHERE asset_id IN(SELECT id FROM catalog.assets WHERE owner_id=ANY($1::uuid[]))`,
			`DELETE FROM catalog.grants WHERE asset_id IN(SELECT id FROM catalog.assets WHERE owner_id=ANY($1::uuid[]))`,
			`DELETE FROM catalog.assets WHERE owner_id=ANY($1::uuid[])`,
			`DELETE FROM catalog.principals WHERE id=ANY($1::uuid[])`,
		} {
			exec(q, []string{owner, other})
		}
	}()
	token := strings.Repeat("g", 32)
	t.Setenv("INTERNAL_TOKEN", token)
	cat := httptest.NewServer((&catalog.Service{DB: db, MaxSize: 1024}).Handler())
	defer cat.Close()
	vector := make([]float64, 768)
	vector[0] = 1
	runtime := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(contracts.Embedding{Model: "groups-test", Revision: "1", Vector: vector})
	}))
	defer runtime.Close()
	srch := httptest.NewServer((&search.Service{DB: db, Catalog: cat.URL, Runtime: runtime.URL}).Handler())
	defer srch.Close()
	call := func(base, method, path, user string, body any, status int, key string) []byte {
		t.Helper()
		data, _ := json.Marshal(body)
		req, _ := http.NewRequest(method, base+path, bytes.NewReader(data))
		req.Header.Set("X-Service-Token", token)
		req.Header.Set("X-Principal", user)
		req.Header.Set("Idempotency-Key", key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var b bytes.Buffer
		b.ReadFrom(res.Body)
		if res.StatusCode != status {
			t.Fatalf("%s %s: got %d want %d (%s)", method, path, res.StatusCode, status, b.String())
		}
		return b.Bytes()
	}
	group := func(name string) string {
		var g catalog.Group
		json.Unmarshal(call(cat.URL, "POST", "/api/v1/groups", owner, map[string]any{"name": name}, 201, ""), &g)
		return g.ID
	}
	g, h := group("Work"), group("Books")
	var ownGroups, otherGroups struct{ Groups []catalog.Group }
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/groups", owner, nil, 200, ""), &ownGroups)
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/groups", other, nil, 200, ""), &otherGroups)
	if len(ownGroups.Groups) != 4 || len(otherGroups.Groups) != 2 || otherGroups.Groups[0].ID != "default" || otherGroups.Groups[1].ID != "all" {
		t.Fatal("group list leaked another user's groups")
	}
	call(cat.URL, "PATCH", "/api/v1/groups/"+g, owner, map[string]any{"name": "New Work"}, 200, "")
	call(cat.URL, "PATCH", "/api/v1/groups/"+g, owner, map[string]any{"name": "Books"}, 409, "")
	call(cat.URL, "PATCH", "/api/v1/groups/"+g, owner, map[string]any{"name": "Work"}, 200, "")

	for _, name := range []string{"", "default", "ALL"} {
		call(cat.URL, "POST", "/api/v1/groups", owner, map[string]any{"name": name}, 400, "")
	}
	call(cat.URL, "POST", "/api/v1/groups", owner, map[string]any{"name": "Work"}, 409, "")
	call(cat.URL, "PATCH", "/api/v1/groups/"+g, other, map[string]any{"name": "stolen"}, 404, "")
	call(cat.URL, "DELETE", "/api/v1/groups/default", owner, nil, 404, "")
	call(cat.URL, "GET", "/api/v1/assets?group_id="+g, other, nil, 404, "")
	call(cat.URL, "GET", "/api/v1/assets?group_id=", owner, nil, 400, "")
	asset := func(name string) string {
		var id string
		if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type,status,tags) VALUES($1,$2,'image/png','ready',ARRAY['groups-token']) RETURNING id`, owner, name).Scan(&id); err != nil {
			t.Fatal(err)
		}
		exec(`INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES($1,gen_random_uuid())`, id)
		return id
	}
	a, b, c := asset("A"), asset("B"), asset("C")
	readAuth := "/internal/assets/" + a + "/authorize?action=read"
	var readable catalog.Asset
	if err := json.Unmarshal(call(cat.URL, "GET", readAuth, owner, nil, 200, ""), &readable); err != nil || readable.ID != a || readable.MIME != "image/png" || readable.BlobID == nil {
		t.Fatalf("read authorization returned wrong delivery metadata: %+v (%v)", readable, err)
	}
	call(cat.URL, "GET", readAuth, other, nil, 404, "")
	exec(`INSERT INTO catalog.grants(asset_id,principal_id,permission) VALUES($1,$2,'read')`, a, other)
	call(cat.URL, "GET", readAuth, other, nil, 200, "")
	exec(`DELETE FROM catalog.grants WHERE asset_id=$1 AND principal_id=$2`, a, other)
	call(cat.URL, "GET", readAuth, other, nil, 404, "")
	list := func(path, user string, want []string, total int) {
		t.Helper()
		var out struct {
			Assets []catalog.Asset
			Total  int
		}
		json.Unmarshal(call(cat.URL, "GET", path, user, nil, 200, ""), &out)
		ids := []string{}
		for _, a := range out.Assets {
			ids = append(ids, a.ID)
		}
		sort.Strings(ids)
		sort.Strings(want)
		if !reflect.DeepEqual(ids, want) || out.Total != total {
			t.Fatalf("wrong list %s: got %v total %d want %v total %d", path, ids, out.Total, want, total)
		}
	}
	list("/api/v1/assets?group_id=default", owner, []string{a, b, c}, 3)
	save := func(id, user string, ids []string, status int) {
		call(cat.URL, "PUT", "/api/v1/assets/"+id+"/groups", user, map[string]any{"group_ids": ids}, status, "")
	}
	save(a, owner, []string{g, h, "all"}, 200)
	list("/api/v1/assets?group_id=default", owner, []string{b, c}, 2)
	list("/api/v1/assets?group_id="+g, owner, []string{a}, 1)
	list("/api/v1/assets?group_id="+h+"&limit=1&offset=1", owner, []string{}, 1)
	list("/api/v1/assets?group_id=all", owner, []string{a, b, c}, 3)
	list("/api/v1/assets?group_id=default&group_id="+g, owner, []string{a, b, c}, 3)
	list("/api/v1/assets?group_id="+g+"&group_id="+h, owner, []string{a}, 1)
	list("/api/v1/assets?group_id="+g+"&group_id="+g, owner, []string{a}, 1)
	call(cat.URL, "GET", "/api/v1/assets?group_id=all&group_id="+g, owner, nil, 400, "")
	list("/api/v1/assets", owner, []string{a, b, c}, 3)
	save(b, other, []string{g}, 404)
	exec(`INSERT INTO catalog.grants(asset_id,principal_id,permission) VALUES($1,$2,'read')`, a, other)
	list("/api/v1/assets?group_id=default", other, []string{a}, 1)
	save(a, other, []string{}, 200)
	list("/api/v1/assets?group_id=default", other, []string{}, 0)
	save(a, other, []string{g}, 404)
	exec(`DELETE FROM catalog.grants WHERE asset_id=$1`, a)
	call(cat.URL, "GET", "/api/v1/assets/"+a+"/groups", other, nil, 404, "")
	// Final authorization filters before result limits and uses the display Asset.
	var blob string
	db.QueryRow(ctx, `SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1`, a).Scan(&blob)
	var hits struct{ Assets []catalog.Asset }
	json.Unmarshal(call(cat.URL, "POST", "/internal/authorize-blobs", owner, map[string]any{"blob_ids": []string{blob}, "group_id": g}, 200, ""), &hits)
	if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
		t.Fatal("shared Blob leaked membership")
	}
	json.Unmarshal(call(cat.URL, "POST", "/internal/authorize-blobs", owner, map[string]any{"blob_ids": []string{blob}, "group_id": []string{g, h}}, 200, ""), &hits)
	if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
		t.Fatal("multi-group authorization lost membership")
	}
	call(cat.URL, "POST", "/internal/authorize-blobs", owner, map[string]any{"blob_ids": []string{blob}, "group_id": []string{"all", g}}, 400, "")
	json.Unmarshal(call(srch.URL, "POST", "/api/v1/search", owner, map[string]any{"query": "groups-token", "mode": "keyword", "group_id": g, "limit": 1}, 200, ""), &hits)
	if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
		t.Fatal("search lost group scope")
	}
	json.Unmarshal(call(srch.URL, "POST", "/api/v1/search", owner, map[string]any{"query": "groups-token", "mode": "keyword", "group_id": []string{g, h}, "limit": 1}, 200, ""), &hits)
	if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
		t.Fatal("search lost multi-group scope")
	}
	call(srch.URL, "POST", "/api/v1/search", owner, map[string]any{"query": "groups-token", "mode": "keyword", "group_id": []string{"all", g}, "limit": 1}, 400, "")
	// Exercise indexed search and final scoped ranking with a shared Blob and lower-ranked membership.
	for _, id := range []string{a, b} {
		var blob string
		if err := db.QueryRow(ctx, `SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1`, id).Scan(&blob); err != nil {
			t.Fatal(err)
		}
		blobs = append(blobs, blob)
		raw, _ := json.Marshal(vector)
		exec(`INSERT INTO search.passages(blob_id,kind,ordinal,content) VALUES($1,'ocr',0,'groupindexedfixture')`, blob)
		exec(`INSERT INTO search.embeddings(blob_id,source_type,ordinal,model_id,model_revision,embedding) VALUES($1,'image',0,'groups-test','1',$2::vector)`, blob, string(raw))
		exec(`INSERT INTO search.perceptual_hashes(blob_id,kind,ordinal,phash) VALUES($1,'image',0,B'0000000000000000000000000000000000000000000000000000000000000000')`, blob)
	}
	for _, mode := range []string{"keyword", "semantic", "hybrid", "perceptual"} {
		json.Unmarshal(call(srch.URL, "POST", "/api/v1/search", owner, map[string]any{"query": "groupindexedfixture", "mode": mode, "asset_id": b, "group_id": g, "limit": 1}, 200, ""), &hits)
		if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
			t.Fatalf("%s search lost membership", mode)
		}
	}
	json.Unmarshal(call(srch.URL, "GET", "/api/v1/assets/"+b+"/recommendations?group_id="+g, owner, nil, 200, ""), &hits)
	if len(hits.Assets) != 1 || hits.Assets[0].ID != a {
		t.Fatal("related recommendations lost group scope")
	}
	// Restore default for c before the final default assertion.
	save(c, owner, []string{h, "default"}, 200)
	// Re-uploading an existing logical Asset applies the destination instead of losing it with the temporary Asset.
	var duplicateUpload catalog.Upload
	json.Unmarshal(call(cat.URL, "POST", "/api/v1/uploads", owner, map[string]any{"filename": "B", "mime_type": "image/png", "size_bytes": 1, "group_id": g}, 201, "duplicate-upload-group"), &duplicateUpload)
	var duplicateBlob string
	if err := db.QueryRow(ctx, `SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1`, b).Scan(&duplicateBlob); err != nil {
		t.Fatal(err)
	}
	call(cat.URL, "POST", "/internal/uploads/"+duplicateUpload.ID+"/complete", owner, map[string]any{"blob_id": duplicateBlob}, 200, "")
	list("/api/v1/assets?group_id="+g, owner, []string{a, b}, 2)
	save(b, owner, []string{"default"}, 200)
	// Series group memberships are independent of constituents, and all hides both series and composite images.
	var series catalog.Asset
	json.Unmarshal(call(cat.URL, "POST", "/api/v1/series", owner, map[string]any{"name": "Comic", "kind": "composite", "member_ids": []string{a, b}}, 200, ""), &series)
	list("/api/v1/assets?group_id="+g, owner, []string{}, 0)
	save(series.ID, owner, []string{g, "default"}, 200)
	list("/api/v1/assets?group_id="+g, owner, []string{series.ID}, 1)
	for _, mode := range []string{"keyword", "semantic", "hybrid"} {
		json.Unmarshal(call(srch.URL, "POST", "/api/v1/search", owner, map[string]any{"query": "groupindexedfixture", "mode": mode, "group_id": g, "limit": 1}, 200, ""), &hits)
		if len(hits.Assets) != 1 || hits.Assets[0].ID != series.ID {
			t.Fatal("indexed series scope lost")
		}
	}

	list("/api/v1/assets?group_id=all", owner, []string{c}, 1)
	save(series.ID, owner, []string{"all"}, 400)
	// Upload request idempotency survives deletion of its initial group.
	payload := map[string]any{"filename": "upload.png", "mime_type": "image/png", "size_bytes": 1, "group_id": h}
	raw := call(cat.URL, "POST", "/api/v1/uploads", owner, payload, 201, "upload-group-key")
	var upload catalog.Upload
	json.Unmarshal(raw, &upload)
	call(cat.URL, "DELETE", "/api/v1/groups/"+h, owner, nil, 204, "")
	raw = call(cat.URL, "POST", "/api/v1/uploads", owner, payload, 201, "upload-group-key")
	var retry catalog.Upload
	json.Unmarshal(raw, &retry)
	call(cat.URL, "GET", "/api/v1/uploads/"+upload.ID, owner, nil, 200, "")
	if upload.ID != retry.ID {
		t.Fatal("retry created another upload")
	}
	payload["group_id"] = "default"
	call(cat.URL, "POST", "/api/v1/uploads", owner, payload, 409, "upload-group-key")
	var membership struct {
		IDs []string `json:"group_ids"`
	}
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets/"+upload.AssetID+"/groups", owner, nil, 200, ""), &membership)
	if !reflect.DeepEqual(membership.IDs, []string{"all"}) {
		t.Fatalf("deleting group moved upload to default: %+v", membership.IDs)
	}
	call(cat.URL, "DELETE", "/api/v1/groups/"+g, owner, nil, 204, "")
	list("/api/v1/assets?group_id=default", owner, []string{series.ID, c}, 2)

	// Same-owner duplicates merge permanently. The newest Asset survives, keeps
	// its name and receives aliases, labels, favorites and memberships.
	x, y := asset("duplicate-one"), asset("duplicate-two")
	exec(`UPDATE catalog.asset_originals SET blob_id=(SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1) WHERE asset_id=$2`, x, y)
	exec(`UPDATE catalog.assets SET tags=ARRAY['label-one'] WHERE id=$1`, x)
	exec(`UPDATE catalog.assets SET tags=ARRAY['label-two'] WHERE id=$1`, y)
	exec(`INSERT INTO catalog.asset_characters(asset_id,name,position) VALUES($1,'hero-one',0),($2,'hero-two',0)`, x, y)
	dedupeGroup := group("Duplicates")
	save(x, owner, []string{dedupeGroup, "default"}, 200)
	save(y, owner, []string{"default"}, 200)
	call(cat.URL, "PUT", "/api/v1/assets/"+x+"/favorite", owner, nil, 204, "")
	var mergedBlob string
	if err := db.QueryRow(ctx, `SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1`, y).Scan(&mergedBlob); err != nil {
		t.Fatal(err)
	}
	exec(`SELECT catalog.merge_asset($1,$2)`, y, x)
	call(cat.URL, "GET", "/api/v1/assets/"+x, owner, nil, 404, "")
	var details catalog.Asset
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets/"+y, owner, nil, 200, ""), &details)
	if !reflect.DeepEqual(details.Tags, []string{"label-two", "label-one"}) || !reflect.DeepEqual(details.Characters, []string{"hero-two", "hero-one"}) || !reflect.DeepEqual(details.Aliases, []string{"duplicate-one"}) {
		t.Fatalf("wrong merged details: %+v", details)
	}
	if !details.IsFavorite {
		t.Fatal("merged favorite was lost")
	}
	var membershipCount int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM catalog.asset_groups WHERE principal_id=$1 AND group_id=$2 AND asset_id=$3`, owner, dedupeGroup, y).Scan(&membershipCount); err != nil || membershipCount != 1 {
		t.Fatalf("merged group rows: %d %v", membershipCount, err)
	}
	var page1, page2 struct {
		Assets []catalog.Asset
		Total  int
	}
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets?q=duplicate-&limit=1&offset=0", owner, nil, 200, ""), &page1)
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets?q=duplicate-&limit=1&offset=1", owner, nil, 200, ""), &page2)
	if page1.Total != 1 || len(page1.Assets) != 1 || page1.Assets[0].ID != y || page2.Total != 1 || len(page2.Assets) != 0 {
		t.Fatalf("merged pagination: %+v %+v", page1, page2)
	}
	// The alias stays searchable even though the duplicate Asset is retired.
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets?q=duplicate-one", owner, nil, 200, ""), &page1)
	if page1.Total != 1 || len(page1.Assets) != 1 || page1.Assets[0].ID != y {
		t.Fatalf("alias search failed: %+v", page1)
	}
	// A later upload of the same content and owner merges into the survivor too.
	var mergedUpload catalog.Upload
	json.Unmarshal(call(cat.URL, "POST", "/api/v1/uploads", owner, map[string]any{"filename": "duplicate-three.png", "mime_type": "image/png", "size_bytes": 1, "group_id": dedupeGroup}, 201, "duplicate-merge-upload"), &mergedUpload)
	var completed map[string]string
	json.Unmarshal(call(cat.URL, "POST", "/internal/uploads/"+mergedUpload.ID+"/complete", owner, map[string]any{"blob_id": mergedBlob}, 200, ""), &completed)
	if completed["asset_id"] != y {
		t.Fatalf("same-hash upload did not reuse the survivor: %+v", completed)
	}
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets/"+y, owner, nil, 200, ""), &details)
	if !reflect.DeepEqual(details.Aliases, []string{"duplicate-one", "duplicate-three.png"}) {
		t.Fatalf("upload alias missing: %+v", details)
	}
	// Another owner's registration stays independent; hidden copies stay hidden.
	var z string
	if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type,status,tags) VALUES($1,'read-only','image/png','ready',ARRAY['private-label']) RETURNING id`, other).Scan(&z); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES($1,$2)`, z, mergedBlob)
	exec(`INSERT INTO catalog.grants(asset_id,principal_id,permission) VALUES($1,$2,'read')`, z, owner)
	var hidden string
	if err := db.QueryRow(ctx, `INSERT INTO catalog.assets(owner_id,filename,mime_type,status,tags) VALUES($1,'hidden-name','image/png','ready',ARRAY['hidden-label']) RETURNING id`, other).Scan(&hidden); err != nil {
		t.Fatal(err)
	}
	exec(`INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES($1,$2)`, hidden, mergedBlob)
	rawDetails := call(cat.URL, "GET", "/api/v1/assets/"+y, owner, nil, 200, "")
	if bytes.Contains(rawDetails, []byte("private-label")) || bytes.Contains(rawDetails, []byte("hidden-name")) || bytes.Contains(rawDetails, []byte("hidden-label")) {
		t.Fatalf("another owner's metadata leaked: %s", rawDetails)
	}
	var duplicates struct{ Assets []catalog.Asset }
	json.Unmarshal(call(cat.URL, "GET", "/api/v1/assets/"+y+"/duplicates", owner, nil, 200, ""), &duplicates)
	if len(duplicates.Assets) != 1 || duplicates.Assets[0].ID != z {
		t.Fatalf("cross-owner duplicate visibility: %+v", duplicates)
	}
	call(cat.URL, "PATCH", "/api/v1/assets/"+y, owner, map[string]any{"tags": []string{"changed"}}, 200, "")
	var tags []string
	if err := db.QueryRow(ctx, `SELECT tags FROM catalog.assets WHERE id=$1`, z).Scan(&tags); err != nil || !reflect.DeepEqual(tags, []string{"private-label"}) {
		t.Fatalf("read-only tags changed: %v %v", tags, err)
	}
	call(cat.URL, "DELETE", "/api/v1/assets/"+y, owner, nil, 204, "")
	call(cat.URL, "GET", "/api/v1/assets/"+z, owner, nil, 200, "")
}
