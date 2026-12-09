package catalog

import (
	"context"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
	"ocms/internal/platform"
)

// A stored icon is valid while its Asset is live, is not hidden as a member of
// a composite series, and still carries the character. Viewer-specific access
// is checked against display_assets when resolving a response.
const validStoredIcon = `NOT EXISTS (
 SELECT 1 FROM catalog.assets a
 WHERE a.id=character_icons.asset_id AND a.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM catalog.series_members m WHERE m.asset_id=character_icons.asset_id AND m.composite)
  AND EXISTS (SELECT 1 FROM catalog.asset_characters ac WHERE ac.asset_id=character_icons.asset_id AND ac.name=character_icons.name)
)`

// Select from single-character images first. Within each group prefer fewer
// characters, then the newest Asset and deterministic ID ordering.
const characterIconOrder = `(v.character_count=1) DESC,v.character_count ASC,v.created_at DESC,v.id DESC`

const ensureCharacterIconsSQL = `WITH visible AS MATERIALIZED (
 SELECT DISTINCT a.id::text AS id,t.name,a.created_at,a.mime_type,cardinality(a.characters) AS character_count
 FROM catalog.display_assets a CROSS JOIN LATERAL unnest(a.characters) t(name)
 WHERE ` + displayed + ` AND btrim(t.name)<>'' AND ($2='' OR t.name=$2)
), needs AS MATERIALIZED (
 SELECT DISTINCT v.name FROM visible v
 WHERE NOT EXISTS (
  SELECT 1 FROM catalog.character_icons ci
  JOIN catalog.assets a ON a.id=ci.asset_id
  WHERE ci.name=v.name AND a.deleted_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM catalog.series_members m WHERE m.asset_id=ci.asset_id AND m.composite)
   AND EXISTS (SELECT 1 FROM catalog.asset_characters ac WHERE ac.asset_id=ci.asset_id AND ac.name=ci.name)
 )
), candidates AS MATERIALIZED (
 SELECT DISTINCT ON (v.name) v.name,v.id::uuid AS asset_id
 FROM visible v JOIN needs n ON n.name=v.name
 WHERE v.mime_type LIKE 'image/%'
 ORDER BY v.name,` + characterIconOrder + `
)
INSERT INTO catalog.character_icons(name,asset_id,updated_at)
SELECT name,asset_id,now() FROM candidates
ON CONFLICT(name) DO UPDATE SET asset_id=EXCLUDED.asset_id,updated_at=now()
WHERE ` + validStoredIcon

const resolveCharacterIconSQL = `WITH visible AS MATERIALIZED (
 SELECT DISTINCT a.id::text AS id,t.name,a.created_at,a.mime_type,cardinality(a.characters) AS character_count
 FROM catalog.display_assets a CROSS JOIN LATERAL unnest(a.characters) t(name)
 WHERE ` + displayed + ` AND btrim(t.name)<>'' AND t.name=$2
), stored AS MATERIALIZED (
 SELECT v.id AS asset_id
 FROM visible v JOIN catalog.character_icons ci ON ci.name=v.name AND ci.asset_id::text=v.id
), fallback AS MATERIALIZED (
 SELECT v.id AS asset_id FROM visible v
 WHERE v.mime_type LIKE 'image/%'
 ORDER BY ` + characterIconOrder + `
 LIMIT 1
)
SELECT COALESCE((SELECT asset_id FROM stored),(SELECT asset_id FROM fallback),'')`

func ensureCharacterIcons(ctx context.Context, tx pgx.Tx, principal, name string) error {
	_, err := tx.Exec(ctx, ensureCharacterIconsSQL, principal, name)
	return err
}

type characterIconResponse struct {
	IconAssetID string `json:"icon_asset_id,omitempty"`
}

func (s *Service) characterIcon(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	values := r.URL.Query()["name"]
	if len(values) != 1 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	name := values[0]
	if strings.TrimSpace(name) == "" || len(name) > 256 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	if err = ensureCharacterIcons(r.Context(), tx, user(r), name); err != nil {
		platform.RespondError(w, err)
		return
	}
	var icon string
	err = tx.QueryRow(r.Context(), resolveCharacterIconSQL, user(r), name).Scan(&icon)
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.JSON(w, 200, characterIconResponse{IconAssetID: icon})
}
