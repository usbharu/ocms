package media

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"
	"ocms/internal/contracts"
	"ocms/internal/platform"
)

const (
	characterIconProfile = "character.icon-v1"
	characterIconMargin  = 2.6
	characterIconSize    = 256
)

func validFace(face contracts.Face) bool {
	for _, value := range []float64{face.X, face.Y, face.W, face.H, face.Score} {
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return false
		}
	}
	return face.W > 0 && face.H > 0 && face.Score >= 0 && face.Score <= 1 &&
		face.X >= 0 && face.Y >= 0 && face.X < 1 && face.Y < 1 &&
		face.X+face.W <= 1.0001 && face.Y+face.H <= 1.0001
}

func largestFace(faces []contracts.Face) (contracts.Face, bool) {
	var best contracts.Face
	found := false
	for _, face := range faces {
		if !validFace(face) {
			continue
		}
		if !found || face.W*face.H > best.W*best.H {
			best = face
			found = true
		}
	}
	return best, found
}

// Keep the face centered with room for hair and shoulders, then clamp the
// square to the frame so FFmpeg never receives an out-of-range crop.
func faceCrop(width, height int, face contracts.Face) (int, int, int, bool) {
	if width <= 0 || height <= 0 || !validFace(face) {
		return 0, 0, 0, false
	}
	side := math.Max(face.W*float64(width), face.H*float64(height)) * characterIconMargin
	if side <= 0 || math.IsNaN(side) || math.IsInf(side, 0) {
		return 0, 0, 0, false
	}
	if limit := float64(min(width, height)); side > limit {
		side = limit
	}
	sideInt := int(math.Round(side))
	if sideInt < 1 {
		sideInt = 1
	}
	half := float64(sideInt) / 2
	centerX := (face.X + face.W/2) * float64(width)
	centerY := (face.Y + face.H/2) * float64(height)
	centerX = math.Min(math.Max(centerX, half), float64(width)-half)
	centerY = math.Min(math.Max(centerY, half), float64(height)-half)
	x := int(math.Round(centerX - half))
	y := int(math.Round(centerY - half))
	x = min(max(x, 0), width-sideInt)
	y = min(max(y, 0), height-sideInt)
	return x, y, sideInt, true
}

func (s *Service) characterIcon(ctx context.Context, j contracts.Job) error {
	dir, err := os.MkdirTemp("", "ocms-character-icon-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	mime, err := s.sourceType(ctx, j.BlobID)
	if err != nil {
		return err
	}
	if !strings.HasPrefix(mime, "image/") || !contracts.ValidMediaMIME(mime) {
		return processingError("MEDIA_UNSUPPORTED")
	}
	input, err := s.download(ctx, j, dir)
	if err != nil {
		return err
	}
	source, err := os.Open(input)
	if err != nil {
		return err
	}
	header := make([]byte, 512)
	n, _ := source.Read(header)
	source.Close()
	if !contracts.ValidMediaMagic(mime, header[:n]) {
		return processingError("MIME_MISMATCH")
	}
	if _, err = probe(ctx, input); err != nil {
		return err
	}
	frame := filepath.Join(dir, "face.png")
	if err = ffmpeg(ctx, input, frame, "-frames:v", "1", "-vf", "scale=512:512:force_original_aspect_ratio=decrease"); err != nil {
		return err
	}
	data, err := os.ReadFile(frame)
	if err != nil {
		return err
	}
	var result contracts.FaceResult
	if err = platform.Call(ctx, "POST", s.Runtime+"/faces", "", map[string]string{"kind": "image", "data": base64.StdEncoding.EncodeToString(data)}, &result); err != nil {
		return processingError("FACE_DETECTION_FAILED")
	}
	if result.Model != contracts.FaceModel || result.Revision != contracts.FaceRevision || len(result.Faces) > 256 {
		return processingError("INVALID_FACE_RESULT")
	}
	face, ok := largestFace(result.Faces)
	if !ok {
		return nil
	}
	file, err := os.Open(frame)
	if err != nil {
		return err
	}
	config, _, err := image.DecodeConfig(file)
	closeErr := file.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	x, y, side, ok := faceCrop(config.Width, config.Height, face)
	if !ok {
		return nil
	}
	icon := filepath.Join(dir, "character-icon.webp")
	filter := fmt.Sprintf("[0:v]crop=%d:%d:%d:%d,scale=%d:%d:flags=lanczos[face];[1:v][face]overlay=0:0:format=auto,format=rgb24", side, side, x, y, characterIconSize, characterIconSize)
	if err = ffmpeg(ctx, frame, icon,
		"-f", "lavfi", "-i", fmt.Sprintf("color=c=white:s=%dx%d:d=1", characterIconSize, characterIconSize),
		"-filter_complex", filter,
		"-frames:v", "1", "-c:v", "libwebp", "-quality", "82"); err != nil {
		return err
	}
	return s.storeOutput(ctx, j, icon, characterIconProfile, "image/webp")
}

func (s *Service) requestCharacterIcon(w http.ResponseWriter, r *http.Request) {
	blob := r.PathValue("id")
	if !platform.ValidID(blob) {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	var exists bool
	err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM media.renditions WHERE source_blob_id=$1 AND profile_id=$2) OR EXISTS(SELECT 1 FROM media.processing_jobs WHERE source_blob_id=$1 AND job_type='character.icon')`, blob, characterIconProfile).Scan(&exists)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	if exists {
		w.WriteHeader(204)
		return
	}
	var id string
	err = s.DB.QueryRow(r.Context(), `INSERT INTO media.processing_jobs(event_id,source_blob_id,job_type) VALUES(gen_random_uuid(),$1,'character.icon') ON CONFLICT DO NOTHING RETURNING id::text`, blob).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		w.WriteHeader(204)
		return
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.JSON(w, 202, map[string]string{"job_id": id})
}
