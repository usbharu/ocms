package transfer

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strconv"
	"time"

	"github.com/minio/minio-go/v7"
	"ocms/internal/platform"
)

const gcBatchSize = 200

func gcGrace() time.Duration {
	seconds, err := strconv.ParseInt(os.Getenv("GC_GRACE_SECONDS"), 10, 64)
	if err != nil || seconds < 1 {
		seconds = 24 * 60 * 60
	}
	return time.Duration(seconds) * time.Second
}

func chunkIDs(ids []string, size int) [][]string {
	if len(ids) == 0 {
		return nil
	}
	chunks := make([][]string, 0, (len(ids)+size-1)/size)
	for len(ids) > 0 {
		n := min(size, len(ids))
		chunks = append(chunks, ids[:n])
		ids = ids[n:]
	}
	return chunks
}

func (s *Service) referencedBlobs(ctx context.Context, ids []string) (map[string]bool, error) {
	referenced := make(map[string]bool)
	for _, base := range []string{s.Catalog, s.Media} {
		if base == "" {
			return nil, errors.New("gc service URL missing")
		}
		for _, batch := range chunkIDs(ids, gcBatchSize) {
			var out struct {
				Referenced []string `json:"referenced"`
			}
			if err := platform.Call(ctx, "POST", platform.URLPath(base, "internal", "blobs", "referenced"), "", map[string]any{"blob_ids": batch}, &out); err != nil {
				return nil, err
			}
			for _, id := range out.Referenced {
				referenced[id] = true
			}
		}
	}
	return referenced, nil
}

func (s *Service) purgeBlobMetadata(ctx context.Context, ids []string) error {
	services := []string{s.Catalog, s.Media, s.Search}
	for _, batch := range chunkIDs(ids, gcBatchSize) {
		for _, base := range services {
			if base == "" {
				return errors.New("gc service URL missing")
			}
			if err := platform.Call(ctx, "POST", platform.URLPath(base, "internal", "blobs", "purge"), "", map[string]any{"blob_ids": batch}, nil); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Service) purgeTables(ctx context.Context) error {
	var result error
	for _, base := range []string{s.Catalog, s.Media, s.Search} {
		if base == "" {
			continue
		}
		if err := platform.Call(ctx, "POST", platform.URLPath(base, "internal", "maintenance"), "", nil, nil); err != nil {
			result = errors.Join(result, err)
		}
	}
	return result
}

// GarbageCollect marks unreferenced originals and, after the grace period and
// a second reference check, removes their encrypted S3 object and metadata.
func (s *Service) GarbageCollect(ctx context.Context) error {
	type blob struct{ id, bucket, key string }
	load := func(query string, args ...any) ([]blob, error) {
		rows, err := s.DB.Query(ctx, query, args...)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		items := []blob{}
		for rows.Next() {
			var b blob
			if err = rows.Scan(&b.id, &b.bucket, &b.key); err != nil {
				return nil, err
			}
			items = append(items, b)
		}
		return items, rows.Err()
	}
	idsOf := func(items []blob) []string {
		ids := make([]string, len(items))
		for i := range items {
			ids[i] = items[i].id
		}
		return ids
	}
	candidates, err := load(`SELECT id,bucket,object_key FROM storage.blobs WHERE status='ready' AND created_at<now()-interval '1 hour' AND (gc_checked_at IS NULL OR gc_checked_at<now()-interval '1 hour') ORDER BY coalesce(gc_checked_at,to_timestamp(0)),id LIMIT $1`, gcBatchSize)
	if err != nil {
		return err
	}
	if len(candidates) > 0 {
		referenced, err := s.referencedBlobs(ctx, idsOf(candidates))
		if err != nil {
			return err
		}
		tx, err := s.DB.Begin(ctx)
		if err != nil {
			return err
		}
		for _, b := range candidates {
			if referenced[b.id] {
				_, err = tx.Exec(ctx, `UPDATE storage.blobs SET gc_checked_at=now() WHERE id=$1 AND status='ready'`, b.id)
			} else {
				_, err = tx.Exec(ctx, `UPDATE storage.blobs SET status='deleting',deleting_at=now(),gc_checked_at=now() WHERE id=$1 AND status='ready'`, b.id)
			}
			if err != nil {
				break
			}
		}
		if err == nil {
			err = tx.Commit(ctx)
		} else {
			_ = tx.Rollback(ctx)
		}
		if err != nil {
			return err
		}
	}
	due, err := load(`SELECT id,bucket,object_key FROM storage.blobs WHERE status='deleting' AND deleting_at<=now()-($1::bigint*interval '1 second') ORDER BY deleting_at,id LIMIT $2`, int64(gcGrace()/time.Second), gcBatchSize)
	if err != nil {
		return err
	}
	if len(due) > 0 {
		referenced, err := s.referencedBlobs(ctx, idsOf(due))
		if err != nil {
			return err
		}
		var failures error
		for _, b := range due {
			if referenced[b.id] {
				if _, err := s.DB.Exec(ctx, `UPDATE storage.blobs SET status='ready',deleting_at=NULL,gc_checked_at=now() WHERE id=$1 AND status='deleting'`, b.id); err != nil {
					failures = errors.Join(failures, err)
				}
				continue
			}
			if err := s.purgeBlobMetadata(ctx, []string{b.id}); err != nil {
				failures = errors.Join(failures, err)
				continue
			}
			if err := s.S3.RemoveObject(ctx, b.bucket, b.key, minio.RemoveObjectOptions{}); err != nil {
				failures = errors.Join(failures, err)
				continue
			}
			tx, err := s.DB.Begin(ctx)
			if err != nil {
				failures = errors.Join(failures, err)
				continue
			}
			_, err = tx.Exec(ctx, `DELETE FROM storage.upload_objects WHERE blob_id=$1 OR (object_key=$2 AND state IN ('writing','duplicate'))`, b.id, b.key)
			if err == nil {
				_, err = tx.Exec(ctx, `DELETE FROM storage.blobs WHERE id=$1 AND status='deleting'`, b.id)
			}
			if err == nil {
				err = tx.Commit(ctx)
			} else {
				_ = tx.Rollback(ctx)
			}
			if err != nil {
				failures = errors.Join(failures, err)
				continue
			}
			platform.Count(ctx, "media.blob.gc_deleted", 1)
			slog.InfoContext(ctx, "storage.blob_collected", "blob_id", b.id)
		}
		if failures != nil {
			return failures
		}
	}
	return s.purgeTables(ctx)
}
