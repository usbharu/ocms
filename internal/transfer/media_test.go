package transfer

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"ocms/internal/contracts"
)

func TestPDFPageProfilesUseSharedConfiguredLimit(t *testing.T) {
	t.Setenv("MEDIA_MAX_PDF_PAGES", "")
	for _, profile := range []string{"pdf.page-1-v1", "pdf.page-50-v1", "pdf.page-51-v1", "pdf.page-70-v1", "pdf.page-500-v1"} {
		if !validPDFProfile(profile) {
			t.Fatal("valid page rejected:", profile)
		}
	}
	for _, profile := range []string{"pdf.page-0-v1", "pdf.page-501-v1", "pdf.page-../-v1", "pdf.page-1-v2"} {
		if validPDFProfile(profile) {
			t.Fatal("invalid page accepted:", profile)
		}
	}
	t.Setenv("MEDIA_MAX_PDF_PAGES", "70")
	if !validPDFProfile("pdf.page-70-v1") || validPDFProfile("pdf.page-71-v1") {
		t.Fatal("configured limit ignored")
	}
}

func TestPDFThumbnailProfilesUseSharedLimit(t *testing.T) {
	t.Setenv("MEDIA_MAX_PDF_PAGES", "70")
	for _, profile := range []string{"pdf.thumbnail-1-v1", "pdf.thumbnail-70-v1"} {
		if !validPDFThumbnailProfile(profile) {
			t.Fatal("valid thumbnail rejected")
		}
	}
	for _, profile := range []string{"pdf.thumbnail-0-v1", "pdf.thumbnail-71-v1", "pdf.thumbnail-../-v1", "pdf.page-1-v1", "pdf.thumbnail-1-v2"} {
		if validPDFThumbnailProfile(profile) {
			t.Fatal("invalid thumbnail accepted")
		}
	}
}

func TestWorkerRenditionReadRequiresJobAuthorization(t *testing.T) {
	const sourceBlob = "00000000-0000-4000-8000-000000000001"
	const jobID = "00000000-0000-4000-8000-000000000002"
	const derivedBlob = "00000000-0000-4000-8000-000000000003"
	for _, rendition := range []string{"", derivedBlob} {
		t.Run(rendition, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var in map[string]string
				if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
					t.Error(err)
				}
				if r.URL.Path != "/internal/jobs/"+jobID+"/authorize" || in["blob_id"] != sourceBlob || in["lease_token"] != "lease" || in["rendition_blob_id"] != rendition {
					t.Error("incorrect Job or rendition authorization")
				}
				w.WriteHeader(403)
			}))
			defer upstream.Close()
			t.Setenv("MEDIA_URL", upstream.URL)
			req := httptest.NewRequest("GET", "/internal/blobs/"+sourceBlob+"/content?rendition="+rendition, nil)
			req.SetPathValue("id", sourceBlob)
			req.Header.Set("X-Job-ID", jobID)
			req.Header.Set("X-Job-Lease", "lease")
			response := httptest.NewRecorder()
			// No DB or S3: a rejected lease must return before either is accessed.
			(&Service{}).workerRead(response, req)
			if response.Code != 403 {
				t.Fatalf("unexpected status %d", response.Code)
			}
		})
	}
	response := httptest.NewRecorder()
	req := httptest.NewRequest("GET", "/internal/blobs/"+sourceBlob+"/content", nil)
	req.SetPathValue("id", sourceBlob)
	req.Header.Set("X-Job-ID", "../"+jobID)
	(&Service{}).workerRead(response, req)
	if response.Code != 403 {
		t.Fatalf("injected Job ID accepted: %d", response.Code)
	}
}

func TestPreviewRequiresAuthorizedRenditionLookup(t *testing.T) {
	const assetID = "00000000-0000-4000-8000-000000000003"
	for _, status := range []int{http.StatusNotFound, http.StatusForbidden} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			calls := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if r.URL.Path != "/internal/assets/"+assetID+"/renditions" || r.Header.Get("X-Principal") != "reader" {
					t.Error("incorrect authorized lookup")
				}
				w.WriteHeader(status)
			}))
			defer upstream.Close()
			t.Setenv("MEDIA_URL", upstream.URL)
			req := httptest.NewRequest("GET", "/api/v1/assets/"+assetID+"/preview", nil)
			req.SetPathValue("id", assetID)
			req.Header.Set("X-Principal", "reader")
			response := httptest.NewRecorder()
			(&Service{}).preview(response, req)
			if response.Code != status || calls != 1 {
				t.Fatalf("status=%d calls=%d", response.Code, calls)
			}
		})
	}
}

func TestFacePreviewRequestsMissingCropOncePerBlob(t *testing.T) {
	const assetID = "00000000-0000-4000-8000-000000000003"
	const blobID = "00000000-0000-4000-8000-000000000004"
	for _, tc := range []struct {
		name     string
		mime     string
		expected int
	}{
		{"image", "image/png", 1},
		{"non-image", "application/pdf", 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			requested := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/internal/assets/" + assetID + "/renditions":
					w.Header().Set("Content-Type", "application/json")
					_ = json.NewEncoder(w).Encode(map[string]any{
						"asset":      map[string]string{"asset_id": assetID, "blob_id": blobID, "mime_type": tc.mime},
						"renditions": []any{},
					})
				case "/internal/blobs/" + blobID + "/character-icon":
					if r.Method != "POST" {
						t.Error("unexpected method")
					}
					requested++
					w.WriteHeader(204)
				default:
					t.Errorf("unexpected path %s", r.URL.Path)
				}
			}))
			defer upstream.Close()
			t.Setenv("MEDIA_URL", upstream.URL)
			req := httptest.NewRequest("GET", "/api/v1/assets/"+assetID+"/preview?face=1", nil)
			req.SetPathValue("id", assetID)
			req.Header.Set("X-Principal", "reader")
			response := httptest.NewRecorder()
			(&Service{}).preview(response, req)
			if response.Code != 404 {
				t.Fatalf("unexpected status %d", response.Code)
			}
			if requested != tc.expected {
				t.Fatalf("face jobs requested=%d want=%d", requested, tc.expected)
			}
		})
	}
}

func TestPreviewSelectionPrefersDisplayAndFallsBack(t *testing.T) {
	items := []contracts.Rendition{
		{Profile: "pdf.page-2-v1", MIME: "image/png"},
		{Profile: "pdf.display-2-v1", MIME: "image/webp"},
		{Profile: "pdf.page-1-v1", MIME: "image/png"},
	}
	if got := selectPreview(items, "2", true, false); got == nil || got.Profile != "pdf.display-2-v1" {
		t.Fatal("display page not preferred")
	}
	if got := selectPreview(items, "2", false, false); got == nil || got.Profile != "pdf.page-2-v1" {
		t.Fatal("full preview changed")
	}
	if got := selectPreview(items[:1], "2", true, false); got == nil || got.Profile != "pdf.page-2-v1" {
		t.Fatal("legacy preview not used")
	}
	if got := selectPreview(items, "3", true, false); got != nil {
		t.Fatal("wrong PDF page selected")
	}
	images := []contracts.Rendition{{Profile: "thumbnail-v1"}, {Profile: "thumbnail.display-v1"}}
	if got := selectPreview(images, "", false, false); got == nil || got.Profile != "thumbnail.display-v1" {
		t.Fatal("display image not preferred")
	}
	faces := []contracts.Rendition{{Profile: "thumbnail.display-v1"}, {Profile: "character.icon-v1"}}
	if got := selectPreview(faces, "", false, true); got == nil || got.Profile != "character.icon-v1" {
		t.Fatal("face icon not preferred")
	}
	if got := selectPreview(images, "", false, true); got == nil || got.Profile != "thumbnail.display-v1" {
		t.Fatal("face icon fallback changed")
	}
	t.Setenv("MEDIA_MAX_PDF_PAGES", "70")
	if !validPDFDisplayProfile("pdf.display-70-v1") || validPDFDisplayProfile("pdf.display-71-v1") || validPDFDisplayProfile("pdf.display-../-v1") {
		t.Fatal("display page limit not enforced")
	}
}
