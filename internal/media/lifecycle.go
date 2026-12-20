package media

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

func (s *Service) referencedBlobs(w http.ResponseWriter, r *http.Request) {
	ids, ok := decodeBlobIDs(w, r)
	if !ok {
		return
	}
	rows, err := s.DB.Query(r.Context(), `SELECT DISTINCT id::text FROM (
 SELECT source_blob_id AS id FROM media.renditions WHERE source_blob_id=ANY($1::uuid[])
 UNION ALL SELECT output_blob_id FROM media.renditions WHERE output_blob_id=ANY($1::uuid[])
 UNION ALL SELECT source_blob_id FROM media.processing_jobs WHERE status IN ('queued','running','retry') AND source_blob_id=ANY($1::uuid[])
) x`, ids)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer rows.Close()
	referenced := []string{}
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			platform.RespondError(w, err)
			return
		}
		referenced = append(referenced, id)
	}
	if rows.Err() != nil {
		platform.RespondError(w, rows.Err())
		return
	}
	platform.JSON(w, 200, map[string]any{"referenced": referenced})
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
		`DELETE FROM media.embedding_checkpoints WHERE job_id IN (SELECT id FROM media.processing_jobs WHERE source_blob_id=ANY($1::uuid[]))`,
		`DELETE FROM media.pdf_page_checkpoints WHERE job_id IN (SELECT id FROM media.processing_jobs WHERE source_blob_id=ANY($1::uuid[]))`,
		`DELETE FROM media.processing_jobs WHERE source_blob_id=ANY($1::uuid[])`,
		`DELETE FROM media.renditions WHERE source_blob_id=ANY($1::uuid[]) OR output_blob_id=ANY($1::uuid[])`,
		`DELETE FROM media.blob_metadata WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM media.blob_state_outbox WHERE blob_id=ANY($1::uuid[])`,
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
		`DELETE FROM media.embedding_checkpoints c USING media.processing_jobs j WHERE c.job_id=j.id AND j.status IN ('completed','failed') AND j.updated_at<now()-interval '7 days'`,
		`DELETE FROM media.pdf_page_checkpoints c USING media.processing_jobs j WHERE c.job_id=j.id AND j.status IN ('completed','failed') AND j.updated_at<now()-interval '7 days'`,
		`DELETE FROM media.processing_jobs WHERE status IN ('completed','failed') AND updated_at<now()-interval '7 days'`,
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
