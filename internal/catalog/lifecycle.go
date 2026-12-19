package catalog

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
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
	rows, err := s.DB.Query(r.Context(), `SELECT DISTINCT o.blob_id::text FROM catalog.asset_originals o JOIN catalog.assets a ON a.id=o.asset_id WHERE o.blob_id=ANY($1::uuid[]) AND a.deleted_at IS NULL`, ids)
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
	var inUse bool
	if err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM catalog.asset_originals o JOIN catalog.assets a ON a.id=o.asset_id WHERE o.blob_id=ANY($1::uuid[]) AND a.deleted_at IS NULL)`, ids).Scan(&inUse); err != nil {
		platform.RespondError(w, err)
		return
	}
	if inUse {
		platform.Error(w, 409, "BLOB_IN_USE")
		return
	}
	for _, query := range []string{
		`DELETE FROM catalog.asset_originals o WHERE o.blob_id=ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM catalog.assets a WHERE a.id=o.asset_id AND a.deleted_at IS NULL)`,
		`DELETE FROM catalog.wd14_results WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM catalog.wd14_character_results WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM catalog.wd14_rating_results WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM catalog.blob_processing_states WHERE blob_id=ANY($1::uuid[])`,
		`DELETE FROM catalog.outbox_events WHERE blob_id=ANY($1::uuid[])`,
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
		`DELETE FROM catalog.outbox_events WHERE delivered_at IS NOT NULL AND delivered_at<now()-interval '24 hours'`,
		`DELETE FROM catalog.upload_request_keys k USING catalog.upload_sessions u WHERE k.upload_id=u.id AND u.expires_at<now()-interval '24 hours'`,
		`DELETE FROM catalog.upload_sessions u WHERE u.expires_at<now()-interval '24 hours' AND NOT EXISTS (SELECT 1 FROM catalog.upload_request_keys k WHERE k.upload_id=u.id)`,
	} {
		if _, err = tx.Exec(r.Context(), query); err != nil && !errors.Is(err, pgx.ErrNoRows) {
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

func (s *Service) assetsBatch(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	var in struct {
		AssetIDs []string `json:"asset_ids"`
	}
	if !platform.DecodeLimit(w, r, &in, 256<<10) {
		return
	}
	if len(in.AssetIDs) > 1000 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	for _, id := range in.AssetIDs {
		if !validID(id) {
			platform.Error(w, 400, "INVALID_REQUEST")
			return
		}
	}
	if len(in.AssetIDs) == 0 {
		platform.JSON(w, 200, map[string]any{"assets": []Asset{}})
		return
	}
	rows, err := s.DB.Query(r.Context(), selectAsset+`WHERE `+allowed+` AND a.id=ANY($2::uuid[]) ORDER BY a.id`, user(r), in.AssetIDs)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer rows.Close()
	assets := []Asset{}
	for rows.Next() {
		a, e := scanAsset(rows)
		if e != nil {
			platform.RespondError(w, e)
			return
		}
		assets = append(assets, a)
	}
	if rows.Err() != nil {
		platform.RespondError(w, rows.Err())
		return
	}
	platform.JSON(w, 200, map[string]any{"assets": assets})
}
