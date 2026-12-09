package media

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"ocms/internal/contracts"
	"ocms/internal/platform"
)

// Run inside the Worker image (or any host with FFmpeg) against a disposable DB.
func TestCharacterIconJobDatabase(t *testing.T) {
	dsn := os.Getenv("OCMS_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("requires disposable OCMS_TEST_DATABASE_URL")
	}
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("requires ffmpeg")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	jobID, blob, lease, output := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	defer exec(`DELETE FROM media.blob_state_outbox WHERE blob_id=$1`, blob)
	defer exec(`DELETE FROM media.renditions WHERE source_blob_id=$1`, blob)
	defer exec(`DELETE FROM media.processing_jobs WHERE source_blob_id=$1`, blob)
	defer exec(`DELETE FROM media.blob_metadata WHERE blob_id=$1`, blob)
	exec(`INSERT INTO media.blob_metadata(blob_id,mime_type) VALUES($1,'image/png')`, blob)
	exec(`INSERT INTO media.processing_jobs(id,event_id,source_blob_id,job_type,status,attempts,lease_token,locked_until) VALUES($1,gen_random_uuid(),$2,'character.icon','running',1,$3,now()+interval '1 hour')`, jobID, blob, lease)

	var source bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 200, 200))
	for y := 0; y < 200; y++ {
		for x := 0; x < 200; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: 120, A: 255})
		}
	}
	if err := png.Encode(&source, img); err != nil {
		t.Fatal(err)
	}
	catalog := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/internal/blobs/"+blob+"/info" {
			t.Errorf("unexpected Catalog request %s %s", r.Method, r.URL.String())
			w.WriteHeader(404)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"mime_type":"image/png"}`))
	}))
	defer catalog.Close()
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "GET" && r.URL.Path == "/internal/blobs/"+blob+"/content":
			if r.Header.Get("X-Job-ID") != jobID || r.Header.Get("X-Job-Lease") != lease {
				t.Error("missing job lease on source download")
			}
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(source.Bytes())
		case r.Method == "POST" && r.URL.Path == "/internal/blobs/"+blob+"/derivatives" && r.URL.Query().Get("profile") == characterIconProfile:
			body, _ := io.ReadAll(r.Body)
			if len(body) < 12 || string(body[:4]) != "RIFF" || string(body[8:12]) != "WEBP" {
				t.Errorf("derivative is not WebP: %q", body[:min(len(body), 12)])
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]string{"blob_id": output})
		default:
			t.Errorf("unexpected Transfer request %s %s", r.Method, r.URL.String())
			w.WriteHeader(404)
		}
	}))
	defer transfer.Close()
	runtime := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "POST" || r.URL.Path != "/faces" {
			t.Errorf("unexpected Runtime request %s %s", r.Method, r.URL.String())
			w.WriteHeader(404)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(contracts.FaceResult{
			Faces:    []contracts.Face{{X: 0.4, Y: 0.4, W: 0.2, H: 0.2, Score: 0.9}},
			Model:    contracts.FaceModel,
			Revision: contracts.FaceRevision,
		})
	}))
	defer runtime.Close()
	s := Service{DB: db, Catalog: catalog.URL, Transfer: transfer.URL, Runtime: runtime.URL}
	job := contracts.Job{ID: jobID, BlobID: blob, Lease: lease}
	if err := s.characterIcon(platform.WithJob(ctx, jobID, lease), job); err != nil {
		t.Fatal(err)
	}
	var profile string
	if err := db.QueryRow(ctx, `SELECT profile_id FROM media.renditions WHERE source_blob_id=$1 AND output_blob_id=$2`, blob, output).Scan(&profile); err != nil {
		t.Fatal(err)
	}
	if profile != characterIconProfile {
		t.Fatalf("unexpected profile %q", profile)
	}
	var count int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM media.renditions WHERE source_blob_id=$1 AND profile_id=$2`, blob, characterIconProfile).Scan(&count); err != nil || count != 1 {
		t.Fatalf("rendition count=%d err=%v", count, err)
	}
}
