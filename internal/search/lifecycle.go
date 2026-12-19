package search

import (
	"net/http"

	"ocms/internal/platform"
)

func decodeBlobIDs(w http.ResponseWriter, r *http.Request) ([]string, bool) {
	var in struct {
		BlobIDs []string `json:"blob_ids"`
	}
	if !platform.Decode(w, r, &in) {
		return nil, false
	}
	if len(in.BlobIDs) > 1000 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return nil, false
	}
	for _, id := range in.BlobIDs {
		if !platform.ValidID(id) {
			platform.Error(w, 400, "INVALID_REQUEST")
			return nil, false
		}
	}
	return in.BlobIDs, true
}

func (s *Service) purgeBlobs(w http.ResponseWriter, r *http.Request) {
	ids, ok := decodeBlobIDs(w, r)
	if !ok {
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	for _, query := range []string{
		`DELETE FROM search.passages WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM search.perceptual_hashes WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM search.audio_fingerprints WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM search.embeddings WHERE blob_id=ANY($1::uuid[])`,
	} {
		if _, err = tx.Exec(r.Context(), query, ids); err != nil {
			platform.RespondError(w, err)
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		platform.RespondError(w, err)
		return
	}
	w.WriteHeader(204)
}

func (s *Service) maintenance(w http.ResponseWriter, r *http.Request) {
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	for _, query := range []string{
		`DELETE FROM search.recommendation_sessions WHERE expires_at<now()-interval '24 hours'`,
		`DELETE FROM search.recommendation_cache WHERE expires_at<now()-interval '24 hours'`,
		`DELETE FROM search.recommendation_history WHERE created_at<now()-interval '24 hours'`,
	} {
		if _, err = tx.Exec(r.Context(), query); err != nil {
			platform.RespondError(w, err)
			return
		}
	}
	if err = tx.Commit(r.Context()); err != nil {
		platform.RespondError(w, err)
		return
	}
	w.WriteHeader(204)
}
