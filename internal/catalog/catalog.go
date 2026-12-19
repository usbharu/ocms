package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"ocms/internal/contracts"
	"ocms/internal/platform"
)

type Service struct {
	DB      *pgxpool.Pool
	MaxSize int64
}
type Asset struct {
	Aliases        []string `json:"aliases,omitempty"`
	BlobAssetIDs   []string `json:"blob_asset_ids,omitempty"`
	MatchedAssetID string   `json:"matched_asset_id,omitempty"`
	SeriesKind     string   `json:"series_kind,omitempty"`
	SeriesVersion  int64    `json:"series_version,omitempty"`
	CompositeID    string   `json:"composite_id,omitempty"`
	CoverAssetID   string   `json:"cover_asset_id,omitempty"`
	BlobIDs        []string `json:"blob_ids,omitempty"`
	MemberIDs      []string `json:"member_ids,omitempty"`
	Rating         string   `json:"rating"`
	IsFavorite     bool     `json:"is_favorite"`
	ID             string   `json:"asset_id"`
	Filename       string   `json:"filename"`
	MIME           string   `json:"mime_type"`
	Tags           []string `json:"tags"`
	Characters     []string `json:"characters"`
	Status         string   `json:"status"`
	BlobID         *string  `json:"blob_id,omitempty"`
}
type Upload struct {
	ID      string  `json:"upload_id"`
	AssetID string  `json:"asset_id"`
	Size    int64   `json:"size_bytes"`
	State   string  `json:"state"`
	BlobID  *string `json:"blob_id,omitempty"`
}

func (s *Service) Handler() http.Handler {
	m := http.NewServeMux()
	s.seriesRoutes(m)
	s.groupRoutes(m)
	m.HandleFunc("GET /internal/assets/{id}/authorize", s.authorizeAsset)
	m.HandleFunc("GET /internal/assets/{id}/recommendation-candidates", s.recommendationCandidates)
	m.HandleFunc("GET /internal/recommendation-dataset", s.recommendationDataset)
	m.HandleFunc("GET /internal/events", s.events)
	m.HandleFunc("POST /internal/events/{id}/ack", s.ackEvent)
	m.HandleFunc("GET /internal/blobs/{id}/info", s.blobInfo)
	m.HandleFunc("POST /internal/blobs/{id}/state", s.blobState)
	m.HandleFunc("POST /internal/blobs/{id}/processing-state", s.updateBlobProcessingState)
	m.HandleFunc("POST /internal/blobs/{id}/tags", s.blobTags)
	m.HandleFunc("POST /internal/authorize-blobs", s.authorizeBlobs)

	m.HandleFunc("POST /internal/principals", s.principal)
	m.HandleFunc("POST /api/v1/uploads", s.create)
	m.HandleFunc("GET /api/v1/uploads/{id}", s.upload)
	m.HandleFunc("POST /internal/uploads/{id}/complete", s.complete)
	m.HandleFunc("GET /api/v1/tags", s.listTags)
	m.HandleFunc("GET /api/v1/characters", s.listCharacters)
	m.HandleFunc("GET /api/v1/characters/icon", s.characterIcon)
	m.HandleFunc("PUT /api/v1/assets/{id}/favorite", s.favorite)
	m.HandleFunc("DELETE /api/v1/assets/{id}/favorite", s.favorite)
	m.HandleFunc("GET /api/v1/assets", s.list)
	m.HandleFunc("GET /api/v1/assets/{id}", s.detail)
	m.HandleFunc("GET /api/v1/assets/{id}/duplicates", s.duplicates)
	m.HandleFunc("PATCH /api/v1/assets/{id}", s.patch)
	m.HandleFunc("DELETE /api/v1/assets/{id}", s.remove)
	m.HandleFunc("POST /internal/assets/{id}/grants", s.grant)
	m.HandleFunc("POST /internal/assets/batch", s.assetsBatch)
	m.HandleFunc("POST /internal/blobs/referenced", s.referencedBlobs)
	m.HandleFunc("POST /internal/blobs/purge", s.purgeBlobs)
	m.HandleFunc("POST /internal/maintenance", s.maintenance)
	return platform.Internal(m)
}
func user(r *http.Request) string { return r.Header.Get("X-Principal") }
func validID(v string) bool       { return platform.ValidID(v) }
func guard(w http.ResponseWriter, r *http.Request) bool {
	if !validID(user(r)) {
		platform.Error(w, 401, "AUTH_REQUIRED")
		return false
	}
	if id := r.PathValue("id"); id != "" && !validID(id) {
		platform.Error(w, 404, "NOT_FOUND")
		return false
	}
	return true
}
func (s *Service) principal(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Issuer  string `json:"issuer"`
		Subject string `json:"subject"`
	}
	if !platform.Decode(w, r, &in) {
		return
	}
	if in.Issuer == "" || in.Subject == "" {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	var id string
	err := s.DB.QueryRow(r.Context(), `INSERT INTO catalog.principals(oidc_issuer,oidc_subject) VALUES($1,$2) ON CONFLICT(kind,oidc_issuer,oidc_subject) DO UPDATE SET oidc_subject=excluded.oidc_subject RETURNING id`, in.Issuer, in.Subject).Scan(&id)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.JSON(w, 200, map[string]string{"principal_id": id})
}
func (s *Service) create(w http.ResponseWriter, r *http.Request) {
	ctx, end := platform.Span(r.Context(), "catalog.create_upload")
	defer end()
	r = r.WithContext(ctx)
	if !guard(w, r) {
		return
	}
	var in struct {
		GroupID  string `json:"group_id,omitempty"`
		Filename string `json:"filename"`
		MIME     string `json:"mime_type"`
		Size     int64  `json:"size_bytes"`
	}
	if !platform.Decode(w, r, &in) {
		return
	}
	if strings.TrimSpace(in.Filename) == "" || len(in.Filename) > 1024 || in.Size < 0 || in.Size > s.MaxSize || !contracts.ValidMediaMIME(in.MIME) {
		platform.Error(w, 400, "MEDIA_UNSUPPORTED")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())

	var out Upload
	key := r.Header.Get("Idempotency-Key")
	if len(key) > 256 {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	payload, _ := json.Marshal(in)
	if key != "" {
		_, err = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtextextended($1,1))`, user(r)+":"+key)
		if err != nil {
			platform.RespondError(w, err)
			return
		}
		var matches bool
		err = tx.QueryRow(r.Context(), `SELECT u.id,u.asset_id,u.expected_size,u.state,k.request=$3::jsonb FROM catalog.upload_request_keys k JOIN catalog.upload_sessions u ON u.id=k.upload_id WHERE k.principal_id=$1 AND k.idempotency_key=$2`, user(r), key, payload).Scan(&out.ID, &out.AssetID, &out.Size, &out.State, &matches)
		if err == nil {
			if !matches {
				platform.Error(w, 409, "IDEMPOTENCY_CONFLICT")
				return
			}
			platform.JSON(w, 201, out)
			return
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			platform.RespondError(w, err)
			return
		}
	}
	if in.GroupID != "" && in.GroupID != "default" && in.GroupID != "all" && !validID(in.GroupID) {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	if validID(in.GroupID) {
		var locked string
		if assetError(w, tx.QueryRow(r.Context(), `SELECT id FROM catalog.content_groups WHERE id=$1 AND principal_id=$2 FOR KEY SHARE`, in.GroupID, user(r)).Scan(&locked)) {
			return
		}
	}
	err = tx.QueryRow(r.Context(), `INSERT INTO catalog.assets(owner_id,filename,mime_type) VALUES($1,$2,$3) RETURNING id`, user(r), in.Filename, in.MIME).Scan(&out.AssetID)
	if err == nil {
		err = tx.QueryRow(r.Context(), `INSERT INTO catalog.upload_sessions(asset_id,expected_size,idempotency_key) VALUES($1,$2,NULLIF($3,'')) RETURNING id,state,expected_size`, out.AssetID, in.Size, r.Header.Get("Idempotency-Key")).Scan(&out.ID, &out.State, &out.Size)
	}
	if err == nil && in.GroupID != "" && in.GroupID != "default" {
		_, err = tx.Exec(r.Context(), `INSERT INTO catalog.default_group_exclusions(principal_id,asset_id) VALUES($1,$2)`, user(r), out.AssetID)
		if err == nil && in.GroupID != "all" {
			_, err = tx.Exec(r.Context(), `INSERT INTO catalog.asset_groups(group_id,principal_id,asset_id) VALUES($1,$2,$3)`, in.GroupID, user(r), out.AssetID)
		}
	}
	if err == nil && key != "" {
		_, err = tx.Exec(r.Context(), `INSERT INTO catalog.upload_request_keys(principal_id,idempotency_key,upload_id,request) VALUES($1,$2,$3,$4::jsonb)`, user(r), key, out.ID, payload)
	}
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.Audit(r.Context(), "asset.created", user(r), out.AssetID)
	platform.JSON(w, 201, out)
}
func (s *Service) getUpload(ctx context.Context, id, principal string) (Upload, error) {
	var u Upload
	err := s.DB.QueryRow(ctx, `SELECT u.id,u.asset_id,u.expected_size,u.state,o.blob_id FROM catalog.upload_sessions u JOIN catalog.assets a ON a.id=u.asset_id LEFT JOIN catalog.asset_originals o ON o.asset_id=a.id WHERE u.id=$1 AND a.owner_id=$2 AND a.deleted_at IS NULL AND (u.expires_at>now() OR u.state='completed')`, id, principal).Scan(&u.ID, &u.AssetID, &u.Size, &u.State, &u.BlobID)
	return u, err
}
func (s *Service) upload(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	u, err := s.getUpload(r.Context(), r.PathValue("id"), user(r))
	if errors.Is(err, pgx.ErrNoRows) {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.JSON(w, 200, u)
}
func (s *Service) complete(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	var in struct {
		BlobID string `json:"blob_id"`
	}
	if !platform.Decode(w, r, &in) {
		return
	}
	if !validID(in.BlobID) {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	if err := lockBlobProcessingState(r.Context(), tx, in.BlobID); err != nil {
		platform.RespondError(w, err)
		return
	}
	var assetID, state string
	duplicateFound := false
	err = tx.QueryRow(r.Context(), `SELECT u.asset_id,u.state FROM catalog.upload_sessions u JOIN catalog.assets a ON a.id=u.asset_id WHERE u.id=$1 AND a.owner_id=$2 AND a.deleted_at IS NULL AND (u.expires_at>now() OR u.state='completed') FOR UPDATE OF u,a`, r.PathValue("id"), user(r)).Scan(&assetID, &state)
	if errors.Is(err, pgx.ErrNoRows) {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	if err == nil && state != "completed" {
		// Serialize completions for this owner's Blob, including uploads with the same name.
		_, err = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtextextended($1,2))`, user(r)+":"+in.BlobID)
		if err == nil {
			_, err = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtextextended($1,12))`, user(r)+":"+in.BlobID)
		}
		if err == nil {
			var duplicate string
			err = tx.QueryRow(r.Context(), `SELECT existing.id FROM catalog.assets current JOIN catalog.asset_originals o ON o.blob_id=$2 JOIN catalog.assets existing ON existing.id=o.asset_id AND existing.owner_id=current.owner_id AND existing.deleted_at IS NULL WHERE current.id=$1 AND existing.id<>current.id ORDER BY existing.created_at DESC,existing.id DESC LIMIT 1 FOR UPDATE OF existing`, assetID, in.BlobID).Scan(&duplicate)
			if errors.Is(err, pgx.ErrNoRows) {
				err = nil
			} else if err == nil {
				// The same owner's identical content is one logical Asset. Keep the
				// existing Asset, retain the new name as an alias and merge the
				// upload destination instead of creating a second registration.
				_, err = tx.Exec(r.Context(), `SELECT catalog.merge_asset($1,$2)`, duplicate, assetID)
				if err == nil {
					assetID = duplicate
					duplicateFound = true
				}
			}
		}
	}
	if err == nil && state == "completed" {
		var existing string
		err = tx.QueryRow(r.Context(), `SELECT blob_id FROM catalog.asset_originals WHERE asset_id=$1`, assetID).Scan(&existing)
		if err == nil && existing != in.BlobID {
			platform.Error(w, 409, "CONFLICT")
			return
		}
	}
	if err == nil {
		_, err = tx.Exec(r.Context(), `INSERT INTO catalog.asset_originals(asset_id,blob_id) VALUES($1,$2) ON CONFLICT DO NOTHING`, assetID, in.BlobID)
	}
	if err == nil {
		_, err = tx.Exec(r.Context(), `UPDATE catalog.upload_sessions SET state='completed' WHERE id=$1`, r.PathValue("id"))
	}
	if err == nil && state != "completed" && !duplicateFound {
		_, err = tx.Exec(r.Context(), `UPDATE catalog.assets SET status=COALESCE((SELECT status FROM catalog.blob_processing_states WHERE blob_id=$2),'stored'),updated_at=now() WHERE id=$1`, assetID, in.BlobID)
		if err == nil {
			err = applyBlobMetadataToAsset(r.Context(), tx, in.BlobID, assetID)
		}
	}
	if err == nil {
		_, err = tx.Exec(r.Context(), `INSERT INTO catalog.outbox_events(blob_id,event_type,traceparent) VALUES($1,'blob.stored',$2) ON CONFLICT DO NOTHING`, in.BlobID, r.Header.Get("Traceparent"))
	}
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.JSON(w, 200, map[string]string{"asset_id": assetID, "state": "completed"})
}

// Ordinary assets have at most one original. Only series need to expand their leaves.
const displayBlobIDs = `CASE WHEN a.series_kind='' THEN ARRAY(SELECT o.blob_id::text WHERE o.blob_id IS NOT NULL) ELSE a.blob_ids END`
const displayBlobAssetIDs = `CASE WHEN a.series_kind='' THEN ARRAY(SELECT o.asset_id::text WHERE o.asset_id IS NOT NULL) ELSE a.blob_asset_ids END`

func assetSelect(favorite string) string {
	return `SELECT a.id,a.filename,a.mime_type,a.tags,a.status,o.blob_id,a.characters,a.rating,` + favorite + `,a.series_kind,a.series_version,a.composite_id,a.cover_asset_id,` + displayBlobIDs + `,a.member_ids,` + displayBlobAssetIDs + ` FROM catalog.display_assets a LEFT JOIN catalog.asset_originals o ON o.asset_id=a.id `
}

var selectAsset = assetSelect(favoriteCondition)

const allowed = `a.deleted_at IS NULL AND (a.owner_id=$1 OR EXISTS(SELECT 1 FROM catalog.grants g WHERE g.asset_id=a.id AND g.principal_id=$1)) AND NOT EXISTS(SELECT 1 FROM catalog.series_leaves l JOIN catalog.assets x ON x.id=l.asset_id WHERE l.series_id=a.id AND NOT(x.owner_id=$1 OR EXISTS(SELECT 1 FROM catalog.grants g WHERE g.asset_id=x.id AND g.principal_id=$1)))`
const displayed = allowed + ` AND a.composite_id=''`

func scanAsset(row pgx.Row) (Asset, error) {
	var a Asset
	err := row.Scan(&a.ID, &a.Filename, &a.MIME, &a.Tags, &a.Status, &a.BlobID, &a.Characters, &a.Rating, &a.IsFavorite, &a.SeriesKind, &a.SeriesVersion, &a.CompositeID, &a.CoverAssetID, &a.BlobIDs, &a.MemberIDs, &a.BlobAssetIDs)
	return a, err
}
func (s *Service) readable(ctx context.Context, id, principal string) (Asset, error) {
	return scanAsset(s.DB.QueryRow(ctx, selectAsset+`WHERE `+allowed+` AND a.id=$2`, principal, id))
}
func assetError(w http.ResponseWriter, err error) bool {
	if errors.Is(err, pgx.ErrNoRows) {
		platform.Error(w, 404, "NOT_FOUND")
		return true
	}
	if err != nil {
		platform.RespondError(w, err)
		return true
	}
	return false
}
func (s *Service) detail(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	a, err := s.readable(r.Context(), r.PathValue("id"), user(r))
	if assetError(w, err) {
		return
	}
	if a.SeriesKind == "" {
		rows, err := s.DB.Query(r.Context(), `SELECT filename FROM catalog.asset_aliases WHERE asset_id=$1 ORDER BY filename COLLATE "C"`, a.ID)
		if assetError(w, err) {
			return
		}
		defer rows.Close()
		for rows.Next() {
			var filename string
			if assetError(w, rows.Scan(&filename)) {
				return
			}
			a.Aliases = append(a.Aliases, filename)
		}
		if assetError(w, rows.Err()) {
			return
		}
	}
	platform.JSON(w, 200, a)
}

type listOptions struct {
	seriesKind   string
	limit        int
	offset       int
	kind         string
	ratings      []string
	hasCharacter []bool
	sort         string
}

func parseListOptions(r *http.Request) (listOptions, error) {
	options := listOptions{limit: 200, kind: r.URL.Query().Get("kind"), seriesKind: r.URL.Query().Get("series_kind"), sort: r.URL.Query().Get("sort")}
	if len(r.URL.Query()["series_kind"]) > 1 || (options.seriesKind != "" && options.seriesKind != "collection" && options.seriesKind != "composite") {
		return options, errors.New("invalid series kind")
	}
	if len(r.URL.Query()["sort"]) > 1 {
		return options, errors.New("duplicate sort parameter")
	}
	switch options.sort {
	case "", "created_desc", "created_asc", "updated_desc", "updated_asc":
	default:
		return options, errors.New("invalid asset sort")
	}
	for key, target := range map[string]*int{"limit": &options.limit, "offset": &options.offset} {
		if values, ok := r.URL.Query()[key]; ok {
			if len(values) != 1 {
				return options, errors.New("duplicate pagination parameter")
			}
			value, err := strconv.Atoi(values[0])
			if err != nil || value < 0 || (key == "limit" && (value == 0 || value > 200)) {
				return options, errors.New("invalid pagination parameter")
			}
			*target = value
		}
	}
	var err error
	options.ratings, err = contracts.ParseRatings(r.URL.Query())
	if err != nil {
		return options, err
	}
	options.hasCharacter, err = contracts.ParseCharacterPresence(r.URL.Query())
	if err != nil {
		return options, err
	}
	switch options.kind {
	case "", "image", "video", "audio", "document", "series":
		return options, nil
	default:
		return options, errors.New("invalid asset kind")
	}
}

func assetOrder(sort string) string {
	switch sort {
	case "created_asc":
		return ` ORDER BY a.created_at ASC,a.id ASC`
	case "updated_desc":
		return ` ORDER BY a.updated_at DESC,a.id DESC`
	case "updated_asc":
		return ` ORDER BY a.updated_at ASC,a.id ASC`
	default:
		return ` ORDER BY a.created_at DESC,a.id DESC`
	}
}

func (s *Service) list(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	options, err := parseListOptions(r)
	if err != nil {
		platform.Error(w, 400, "INVALID_PAGINATION")
		return
	}
	groups, ok := s.requestGroups(w, r)
	if !ok {
		return
	}
	q := r.URL.Query().Get("q")
	where := `WHERE ` + displayed + ` AND ($2='' OR strpos(lower(a.filename),lower($2))>0 OR EXISTS(SELECT 1 FROM catalog.asset_aliases al WHERE al.asset_id=a.id AND strpos(lower(al.filename),lower($2))>0) OR EXISTS(SELECT 1 FROM unnest(a.tags) t WHERE strpos(lower(t),lower($2))>0) OR EXISTS(SELECT 1 FROM unnest(a.characters) c WHERE strpos(lower(c),lower($2))>0)) AND ($3='' OR split_part(a.mime_type,'/',1)=$3 OR ($3='series' AND a.series_kind<>'') OR ($3='document' AND a.series_kind='' AND split_part(a.mime_type,'/',1) NOT IN ('image','video','audio')))`
	where += ` AND ($4='' OR $4=ANY(a.tags)) AND ($5='' OR $5=ANY(a.characters))`
	where += ` AND ($6::text[] IS NULL OR a.rating=ANY($6))`
	favorites, err := favoriteFilter(r)
	if err != nil {
		platform.Error(w, 400, "INVALID_FAVORITES")
		return
	}
	if options.seriesKind == "collection" {
		where += ` AND a.series_kind='collection'`
	} else if options.seriesKind == "composite" {
		where += ` AND a.series_kind='composite'`
	}
	order := assetOrder(options.sort)
	where += ` AND ` + groupCondition(7)
	where += ` AND ($8::bool[] IS NULL OR (cardinality(a.characters)>0)=ANY($8))`
	countQuery := `SELECT count(*) FROM catalog.display_assets a ` + where
	pageQuery := selectAsset + `WHERE a.id IN (SELECT a.id FROM catalog.display_assets a ` + where + order + ` LIMIT $9 OFFSET $10)` + order
	if favorites {
		// Resolve the principal's favorites once, page first, then expand the
		// display metadata for the selected rows. The default remains favorite
		// registration order; an explicit Asset sort overrides it.
		countQuery = favoriteTargetsCTE + ` SELECT count(*) FROM catalog.display_assets a JOIN favorite_targets ft ON ft.asset_id=a.id ` + where
		pageOrder := ` ORDER BY ft.created_at DESC,a.id DESC`
		outerOrder := ` ORDER BY p.favorite_at DESC,a.id DESC`
		if options.sort != "" {
			pageOrder = order
			outerOrder = order
		}
		pageQuery = favoriteTargetsCTE + `,paged AS MATERIALIZED (SELECT a.id,ft.created_at AS favorite_at FROM catalog.display_assets a JOIN favorite_targets ft ON ft.asset_id=a.id ` + where + pageOrder + ` LIMIT $9 OFFSET $10)` + assetSelect(`TRUE`) + `JOIN paged p ON p.id=a.id ` + outerOrder
	}
	var total int
	err = s.DB.QueryRow(r.Context(), countQuery, user(r), q, options.kind, r.URL.Query().Get("tag"), r.URL.Query().Get("character"), options.ratings, []string(groups), options.hasCharacter).Scan(&total)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	rows, err := s.DB.Query(r.Context(), pageQuery, user(r), q, options.kind, r.URL.Query().Get("tag"), r.URL.Query().Get("character"), options.ratings, []string(groups), options.hasCharacter, options.limit, options.offset)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer rows.Close()
	items := []Asset{}
	for rows.Next() {
		a, err := scanAsset(rows)
		if err != nil {
			platform.RespondError(w, err)
			return
		}
		items = append(items, a)
	}
	if rows.Err() != nil {
		platform.RespondError(w, rows.Err())
		return
	}
	platform.JSON(w, 200, map[string]any{"assets": items, "total": total})
}
func (s *Service) duplicates(w http.ResponseWriter, r *http.Request) {
	ratings, err := contracts.ParseRatings(r.URL.Query())
	if err != nil {
		platform.Error(w, 400, "INVALID_RATING")
		return
	}
	hasCharacter, err := contracts.ParseCharacterPresence(r.URL.Query())
	if err != nil {
		platform.Error(w, 400, "INVALID_CHARACTER_PRESENCE")
		return
	}
	if !guard(w, r) {
		return
	}
	a, err := s.readable(r.Context(), r.PathValue("id"), user(r))
	if assetError(w, err) {
		return
	}
	favorites, err := favoriteFilter(r)
	if err != nil {
		platform.Error(w, 400, "INVALID_FAVORITES")
		return
	}
	groups, ok := s.requestGroups(w, r)
	if !ok {
		return
	}
	filter := ` AND ` + groupCondition(5)
	if favorites {
		filter += ` AND ` + favoriteCondition
	}
	items := []Asset{}
	sourceBlobs := a.BlobIDs
	sourceID := a.ID
	if a.CompositeID != "" {
		sourceID = a.CompositeID
	}
	if len(a.BlobIDs) > 0 {
		rows, err := s.DB.Query(r.Context(), selectAsset+`WHERE `+displayed+` AND a.blob_ids && $2::text[] AND a.id<>$3 AND ($4::text[] IS NULL OR a.rating=ANY($4))`+filter+` AND ($6::bool[] IS NULL OR (cardinality(a.characters)>0)=ANY($6)) ORDER BY a.created_at LIMIT 200`, user(r), a.BlobIDs, sourceID, ratings, []string(groups), hasCharacter)
		if err != nil {
			platform.RespondError(w, err)
			return
		}
		defer rows.Close()
		for rows.Next() {
			a, err := scanAsset(rows)
			if assetError(w, err) {
				return
			}
			for i, blob := range a.BlobIDs {
				for _, sourceBlob := range sourceBlobs {
					if blob == sourceBlob && i < len(a.BlobAssetIDs) {
						a.MatchedAssetID = a.BlobAssetIDs[i]
					}
				}
			}
			items = append(items, a)
		}
		if rows.Err() != nil {
			platform.RespondError(w, rows.Err())
			return
		}
	}
	platform.JSON(w, 200, map[string]any{"assets": items})
}
func (s *Service) patch(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	a, err := s.readable(r.Context(), r.PathValue("id"), user(r))
	if assetError(w, err) {
		return
	}
	if a.SeriesKind != "" {
		platform.Error(w, 409, "EDIT_SERIES_MEMBERS")
		return
	}
	var in struct {
		Filename   *string   `json:"filename"`
		Tags       *[]string `json:"tags"`
		Characters *[]string `json:"characters"`
		Rating     *string   `json:"rating"`
	}
	if !platform.Decode(w, r, &in) {
		return
	}
	if in.Filename != nil && (strings.TrimSpace(*in.Filename) == "" || len(*in.Filename) > 1024) {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	if (in.Rating != nil && !contracts.ValidRating(*in.Rating)) || (in.Tags != nil && !validAssetTags(*in.Tags)) || (in.Characters != nil && !validCharacters(*in.Characters)) {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	if in.Tags != nil {
		tags := contracts.NormalizeTags(*in.Tags)
		in.Tags = &tags
	}
	if in.Characters != nil {
		characters := contracts.NormalizeTags(*in.Characters)
		in.Characters = &characters
	}

	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	// Names, labels and ratings belong to the selected Asset.
	targets := `a.deleted_at IS NULL AND (a.owner_id=$1 OR EXISTS(SELECT 1 FROM catalog.grants g WHERE g.asset_id=a.id AND g.principal_id=$1 AND g.permission IN ('write','admin'))) AND a.id=$2`
	tag, err := tx.Exec(r.Context(), `UPDATE catalog.assets a SET filename=coalesce($3,filename),tags=coalesce($4,tags),rating=coalesce($5,rating),rating_manual=rating_manual OR $5::text IS NOT NULL,updated_at=now() WHERE `+targets, user(r), r.PathValue("id"), in.Filename, in.Tags, in.Rating)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	if tag.RowsAffected() == 0 {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	if in.Characters != nil {
		_, err = tx.Exec(r.Context(), `DELETE FROM catalog.asset_characters WHERE asset_id=$1`, r.PathValue("id"))
		if err == nil {
			_, err = tx.Exec(r.Context(), `INSERT INTO catalog.asset_characters(asset_id,name,position) SELECT $1,name,n FROM unnest($2::text[]) WITH ORDINALITY AS c(name,n) ON CONFLICT DO NOTHING`, r.PathValue("id"), *in.Characters)
		}
	}
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	platform.Audit(r.Context(), "asset.updated", user(r), r.PathValue("id"))
	s.detail(w, r)
}
func (s *Service) remove(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	parents, err := parentSeriesIDs(r.Context(), tx, r.PathValue("id"))
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	if err = lockAssetKeys(r.Context(), tx, append(parents, r.PathValue("id"))...); err != nil {
		platform.RespondError(w, err)
		return
	}
	var id string
	err = tx.QueryRow(r.Context(), `SELECT a.id FROM catalog.assets a WHERE a.id=$2 AND a.deleted_at IS NULL AND (a.owner_id=$1 OR EXISTS(SELECT 1 FROM catalog.grants g WHERE g.asset_id=a.id AND g.principal_id=$1 AND g.permission='admin')) FOR UPDATE OF a`, user(r), r.PathValue("id")).Scan(&id)
	if assetError(w, err) {
		return
	}
	var series bool
	err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM catalog.series WHERE asset_id=$1)`, id).Scan(&series)
	if err == nil && series {
		err = dissolveSeries(r.Context(), tx, id)
	} else if err == nil {
		_, err = tx.Exec(r.Context(), `UPDATE catalog.assets SET status='deleted',deleted_at=now(),updated_at=now() WHERE id=$1`, id)
		if err == nil {
			_, err = tx.Exec(r.Context(), `UPDATE catalog.series SET version=version+1 WHERE asset_id IN (SELECT series_id FROM catalog.series_members WHERE asset_id=$1)`, id)
		}
		if err == nil {
			_, err = tx.Exec(r.Context(), `DELETE FROM catalog.series_members WHERE asset_id=$1`, id)
		}
		if err == nil {
			rows, e := tx.Query(r.Context(), `SELECT s.asset_id::text FROM catalog.series s WHERE s.kind='composite' AND (SELECT count(*) FROM catalog.series_members WHERE series_id=s.asset_id)<2`)
			if e != nil {
				err = e
			} else {
				dissolve := []string{}
				for rows.Next() {
					var v string
					if e = rows.Scan(&v); e != nil {
						break
					}
					dissolve = append(dissolve, v)
				}
				if e == nil {
					e = rows.Err()
				}
				rows.Close()
				err = e
				for _, v := range dissolve {
					if err == nil {
						err = dissolveSeries(r.Context(), tx, v)
					}
				}
			}
		}
	}
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}

	platform.Audit(r.Context(), "asset.deleted", user(r), r.PathValue("id"))
	w.WriteHeader(204)
}
func (s *Service) grant(w http.ResponseWriter, r *http.Request) {
	if !guard(w, r) {
		return
	}
	var in struct {
		Principal  string `json:"principal_id"`
		Permission string `json:"permission"`
	}
	if !platform.Decode(w, r, &in) {
		return
	}
	if !validID(in.Principal) || (in.Permission != "read" && in.Permission != "write" && in.Permission != "admin") {
		platform.Error(w, 400, "INVALID_REQUEST")
		return
	}
	tx, err := s.DB.Begin(r.Context())
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	defer tx.Rollback(r.Context())
	if err = lockAssetKeys(r.Context(), tx, r.PathValue("id")); err != nil {
		platform.RespondError(w, err)
		return
	}
	var owner bool
	err = tx.QueryRow(r.Context(), `SELECT owner_id=$1 FROM catalog.assets WHERE id=$2 AND deleted_at IS NULL FOR UPDATE`, user(r), r.PathValue("id")).Scan(&owner)
	if assetError(w, err) {
		return
	}
	if !owner {
		platform.Error(w, 404, "NOT_FOUND")
		return
	}
	var member bool
	err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM catalog.series_members WHERE asset_id=$1)`, r.PathValue("id")).Scan(&member)
	if err != nil {
		platform.RespondError(w, err)
		return
	}
	if member {
		platform.Error(w, 409, "CHANGE_PARENT_SERIES_ACL")
		return
	}
	_, err = tx.Exec(r.Context(), `INSERT INTO catalog.grants(asset_id,principal_id,permission)
 SELECT id,$3::uuid,$4 FROM catalog.assets WHERE owner_id=$1 AND (id=$2 OR id IN (SELECT asset_id FROM catalog.series_leaves WHERE series_id=$2) OR id IN(SELECT asset_id FROM catalog.series_members WHERE series_id=$2))
 ON CONFLICT(asset_id,principal_id) DO UPDATE SET permission=excluded.permission`, user(r), r.PathValue("id"), in.Principal, in.Permission)
	// A work in multiple collections must not acquire a different ACL from its other parents.
	if err == nil {
		var conflict bool
		err = tx.QueryRow(r.Context(), `WITH affected AS (
 SELECT $1::uuid AS id
 UNION SELECT asset_id FROM catalog.series_members WHERE series_id=$1
 UNION SELECT asset_id FROM catalog.series_leaves WHERE series_id=$1
) SELECT EXISTS(SELECT 1 FROM catalog.series_members m
 WHERE (m.series_id IN (SELECT id FROM affected) OR m.asset_id IN (SELECT id FROM affected))
   AND (SELECT coalesce(jsonb_object_agg(principal_id,permission),'{}') FROM catalog.grants WHERE asset_id=m.series_id)
       <>(SELECT coalesce(jsonb_object_agg(principal_id,permission),'{}') FROM catalog.grants WHERE asset_id=m.asset_id))`, r.PathValue("id")).Scan(&conflict)
		if err == nil && conflict {
			platform.Error(w, 409, "SERIES_ACL_MISMATCH")
			return
		}
	}
	if err == nil {
		err = tx.Commit(r.Context())
	}
	if err != nil {
		platform.RespondError(w, err)
		return
	}

	platform.Audit(r.Context(), "asset.permission_changed", user(r), r.PathValue("id"))
	w.WriteHeader(204)
}
