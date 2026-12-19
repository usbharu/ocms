package transfer

import (
	"context"
	"fmt"
	"net/http"
	"ocms/internal/catalog"
	"ocms/internal/contracts"
	"ocms/internal/platform"
	"os"
	"strconv"
	"strings"
	"time"
)

func stringID(b []byte) string {
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
func (s *Service) authorizeJob(w http.ResponseWriter, r *http.Request) bool {
	id, jobID := r.PathValue("id"), r.Header.Get("X-Job-ID")
	if !platform.ValidID(id) {
		platform.Error(w, 404, "NOT_FOUND")
		return false
	}
	if !platform.ValidID(jobID) {
		platform.Error(w, 403, "JOB_FORBIDDEN")
		return false
	}
	in := map[string]string{"blob_id": id, "lease_token": r.Header.Get("X-Job-Lease"), "rendition_blob_id": r.URL.Query().Get("rendition")}
	if err := platform.Call(r.Context(), "POST", platform.URLPath(os.Getenv("MEDIA_URL"), "internal", "jobs", jobID, "authorize"), "", in, nil); err != nil {
		platform.Error(w, 403, "JOB_FORBIDDEN")
		return false
	}
	return true
}
func (s *Service) workerRead(w http.ResponseWriter, r *http.Request) {
	if !s.authorizeJob(w, r) {
		return
	}
	blob := r.PathValue("id")
	if rendition := r.URL.Query().Get("rendition"); rendition != "" {
		blob = rendition
	}
	s.serveBlob(w, r, catalog.Asset{ID: blob, BlobID: &blob, MIME: "application/octet-stream"}, "media-worker")
}
func (s *Service) derivative(w http.ResponseWriter, r *http.Request) {
	if !s.authorizeJob(w, r) {
		return
	}
	profile := r.URL.Query().Get("profile")
	// Versioned fixed profiles prevent caller-controlled reuse of a different transform.
	switch profile {
	case "image.webp-v1", "thumbnail-v1", "thumbnail.display-v1", "character.icon-v1", "video.mp4-v1", "audio.opus-v1", "pdf.page-1-v1":
	default:
		if !validPDFProfile(profile) && !validPDFThumbnailProfile(profile) && !validPDFDisplayProfile(profile) {
			platform.Error(w, 400, "PROFILE_UNSUPPORTED")
			return
		}
	}
	size, err := strconv.ParseInt(r.Header.Get("X-Size-Bytes"), 10, 64)
	if err != nil || size < 0 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	blob, err := s.store(r.Context(), r.Body, size, derivativeOperation(r.PathValue("id"), profile))
	if err != nil {
		storeError(w, err)
		return
	}
	platform.JSON(w, 200, map[string]string{"blob_id": blob})
}
func (s *Service) rendition(w http.ResponseWriter, r *http.Request) { s.derivedContent(w, r, false) }
func (s *Service) preview(w http.ResponseWriter, r *http.Request)   { s.derivedContent(w, r, true) }
func (s *Service) derivedContent(w http.ResponseWriter, r *http.Request, preview bool) {
	id := r.PathValue("id")
	if !platform.ValidID(id) {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	user := r.Header.Get("X-Principal")
	var list struct {
		Asset      catalog.Asset         `json:"asset"`
		Renditions []contracts.Rendition `json:"renditions"`
	}
	if err := platform.Call(r.Context(), "GET", platform.URLPath(os.Getenv("MEDIA_URL"), "internal", "assets", id, "renditions"), user, nil, &list); err != nil {
		platform.RespondError(w, err)
		return
	}
	a := list.Asset
	if a.ID == "" || a.BlobID == nil {
		platform.Error(w, 503, "SERVICE_UNAVAILABLE")
		return
	}
	face := preview && r.URL.Query().Get("face") == "1"
	var selected *contracts.Rendition
	if preview {
		selected = selectPreview(list.Renditions, r.URL.Query().Get("page"), r.URL.Query().Get("thumbnail") == "1", face)
	} else {
		for i := range list.Renditions {
			if list.Renditions[i].ID == r.PathValue("rendition") {
				selected = &list.Renditions[i]
				break
			}
		}
	}
	if face && strings.HasPrefix(a.MIME, "image/") && (selected == nil || selected.Profile != "character.icon-v1") {
		s.requestCharacterIcon(r.Context(), *a.BlobID)
	}
	if selected != nil {
		a.BlobID = &selected.BlobID
		a.MIME = selected.MIME
		s.serveBlob(w, r, a, user)
		return
	}
	platform.Error(w, 404, "PREVIEW_NOT_FOUND")
}

func validPDFProfile(profile string) bool {
	const prefix = "pdf.page-"
	const suffix = "-v1"
	if !strings.HasPrefix(profile, prefix) || !strings.HasSuffix(profile, suffix) {
		return false
	}
	n, err := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(profile, prefix), suffix))
	return err == nil && n >= 1 && n <= platform.PDFPageLimit()
}

func validPDFThumbnailProfile(profile string) bool {
	return strings.HasPrefix(profile, "pdf.thumbnail-") && validPDFProfile(strings.Replace(profile, "pdf.thumbnail-", "pdf.page-", 1))
}

func validPDFDisplayProfile(profile string) bool {
	return strings.HasPrefix(profile, "pdf.display-") && validPDFProfile(strings.Replace(profile, "pdf.display-", "pdf.page-", 1))
}

func selectPreview(renditions []contracts.Rendition, page string, thumbnail, face bool) *contracts.Rendition {
	if page == "" {
		page = "1"
	}
	profiles := []string{"thumbnail.display-v1", "thumbnail-v1", "pdf.page-" + page + "-v1"}
	if thumbnail {
		profiles = []string{"thumbnail.display-v1", "pdf.display-" + page + "-v1", "thumbnail-v1", "pdf.page-" + page + "-v1"}
	}
	if face {
		profiles = append([]string{"character.icon-v1"}, profiles...)
	}
	for _, profile := range profiles {
		for i := range renditions {
			if renditions[i].Profile == profile {
				return &renditions[i]
			}
		}
	}
	return nil
}

// Representative icons request their face crop lazily. The Media service owns
// job deduplication; the preview always falls back to the ordinary thumbnail.
func (s *Service) requestCharacterIcon(ctx context.Context, blob string) {
	if !platform.ValidID(blob) {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	_ = platform.Call(ctx, "POST", platform.URLPath(os.Getenv("MEDIA_URL"), "internal", "blobs", blob, "character-icon"), "", nil, nil)
}
