package media

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"ocms/internal/contracts"
)

func TestLargestFaceIgnoresInvalidBoxes(t *testing.T) {
	faces := []contracts.Face{
		{X: 0.1, Y: 0.1, W: 0.1, H: 0.1, Score: 0.8},
		{X: 0.2, Y: 0.2, W: 0.3, H: 0.2, Score: 0.7},
		{X: 0, Y: 0, W: 0, H: 0.1, Score: 0.9},
		{X: 0.9, Y: 0.9, W: 0.2, H: 0.2, Score: 0.9},
	}
	face, ok := largestFace(faces)
	if !ok || face.W != 0.3 || face.H != 0.2 {
		t.Fatalf("unexpected face: %+v", face)
	}
}

func TestFaceCropCentersAndClamps(t *testing.T) {
	x, y, side, ok := faceCrop(500, 400, contracts.Face{X: 0.4, Y: 0.4, W: 0.2, H: 0.2, Score: 0.9})
	if !ok || side != 260 || x != 120 || y != 70 {
		t.Fatalf("unexpected crop: %d %d %d %v", x, y, side, ok)
	}
	x, y, side, ok = faceCrop(200, 100, contracts.Face{X: 0.9, Y: 0.9, W: 0.1, H: 0.1, Score: 0.9})
	if !ok || side != 52 || x != 148 || y != 48 {
		t.Fatalf("unexpected clamped crop: %d %d %d %v", x, y, side, ok)
	}
}

func TestCharacterIconRequestDatabase(t *testing.T) {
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
	blob := uuid.NewString()
	defer db.Exec(ctx, `DELETE FROM media.blob_state_outbox WHERE blob_id=$1`, blob)
	defer db.Exec(ctx, `DELETE FROM media.renditions WHERE source_blob_id=$1`, blob)
	defer db.Exec(ctx, `DELETE FROM media.processing_jobs WHERE source_blob_id=$1`, blob)
	s := Service{DB: db}
	request := func() int {
		t.Helper()
		req := httptest.NewRequest("POST", "/internal/blobs/"+blob+"/character-icon", nil)
		req.SetPathValue("id", blob)
		response := httptest.NewRecorder()
		s.requestCharacterIcon(response, req)
		return response.Code
	}
	if code := request(); code != http.StatusAccepted {
		t.Fatalf("unexpected enqueue status %d", code)
	}
	if code := request(); code != http.StatusNoContent {
		t.Fatalf("duplicate enqueue status %d", code)
	}
	var count int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM media.processing_jobs WHERE source_blob_id=$1 AND job_type='character.icon'`, blob).Scan(&count); err != nil || count != 1 {
		t.Fatalf("job count=%d err=%v", count, err)
	}
	if _, err := db.Exec(ctx, `INSERT INTO media.renditions(source_blob_id,output_blob_id,profile_id,encoder_version,mime_type) VALUES($1,gen_random_uuid(),'character.icon-v1','test','image/webp')`, blob); err != nil {
		t.Fatal(err)
	}
	if code := request(); code != http.StatusNoContent {
		t.Fatalf("existing icon status %d", code)
	}
}

func TestFaceCropLimitsToFrame(t *testing.T) {
	_, _, side, ok := faceCrop(300, 120, contracts.Face{X: 0.1, Y: 0.1, W: 0.8, H: 0.8, Score: 0.9})
	if !ok || side != 120 {
		t.Fatalf("unexpected square: %d %v", side, ok)
	}
	if _, _, _, ok := faceCrop(0, 120, contracts.Face{X: 0.1, Y: 0.1, W: 0.2, H: 0.2, Score: 0.9}); ok {
		t.Fatal("zero width accepted")
	}
	if _, _, _, ok := faceCrop(200, 100, contracts.Face{X: 0.1, Y: 0.1, W: 0, H: 0.2, Score: 0.9}); ok {
		t.Fatal("zero face accepted")
	}
}
