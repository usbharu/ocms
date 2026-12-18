import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { Asset } from '../../lib/assets';
import { GroupScopeSelect } from '../groups/GroupScopeSelect';
import { AssetViewer } from '../library/AssetViewer';
import { FavoriteButton } from '../library/FavoriteButton';
import { Thumbnail } from '../library/Thumbnail';
import { Button } from '../ui/button';
import { NativeSelect } from '../ui/native-select';

type Series = Asset & { members: Asset[]; editable: boolean };
type Suggestion = Asset & { reasons?: string[] };
type Request = (path: string, init?: RequestInit) => Promise<unknown>;

export function SeriesPage({ request }: { request: Request }) {
  const location = useLocation();
  const navigate = useNavigate();
  const parts = location.pathname.split('/');
  const creating = parts[2] === 'new';
  const editing = creating || parts[3] === 'edit';
  const viewing = parts[3] === 'view';
  const id = creating ? '' : parts[2];
  const params = new URLSearchParams(location.search);
  const source = params.get('source') || '';
  const listKind = ['collection', 'composite'].includes(
    params.get('series_kind') || '',
  )
    ? params.get('series_kind') || ''
    : '';
  const initialMember = params.get('member') || '';
  const initialLocation: Pick<Asset, 'page_number' | 'start_ms' | 'end_ms'> =
    {};
  for (const key of ['page_number', 'start_ms', 'end_ms'] as const) {
    const raw = params.get(key);
    const value = Number(raw);
    if (
      raw !== null &&
      /^\d+$/.test(raw) &&
      Number.isSafeInteger(value) &&
      (key !== 'page_number' || value > 0)
    )
      initialLocation[key] = value;
  }
  const [series, setSeries] = useState<Series | null>(null);
  const [items, setItems] = useState<Asset[]>([]);
  const [members, setMembers] = useState<Asset[]>([]);
  const [leaves, setLeaves] = useState<Asset[]>([]);
  const [kind, setKind] = useState<'collection' | 'composite'>('collection');
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [candidateLoading, setCandidateLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingIds, setDeletingIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const deleting = useRef(new Set<string>());
  const [candidateError, setCandidateError] = useState('');
  const [retry, setRetry] = useState(0);
  const [candidateSearch, setCandidateSearch] = useState(0);
  const [index, setIndex] = useState(0);
  const [total, setTotal] = useState(0);
  const page = Math.max(1, Number(params.get('page')) || 1);

  function seriesListURL(nextPage = 1, nextKind = listKind) {
    const query = new URLSearchParams();
    if (nextKind) query.set('series_kind', nextKind);
    if (nextPage > 1) query.set('page', String(nextPage));
    return `/series${query.size ? `?${query}` : ''}`;
  }

  // Fetches are scoped to this route; stale responses cannot replace a new draft.
  // biome-ignore lint/correctness/useExhaustiveDependencies: request uses the current authenticated session.
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const load = async () => {
      if (id) {
        const value = (await request(
          `/api/v1/series/${encodeURIComponent(id)}`,
        )) as Series;
        const flattened: Asset[] = [];
        for (const member of value.members) {
          if (member.series_kind) {
            const nested = (await request(
              `/api/v1/series/${member.asset_id}`,
            )) as Series;
            flattened.push(...nested.members);
          } else flattened.push(member);
        }
        if (!active) return;
        setSeries(value);
        setName(value.filename);
        setKind(value.series_kind || 'collection');
        setMembers(value.members);
        setLeaves(flattened);
        setIndex(
          Math.max(
            0,
            flattened.findIndex((a) => a.asset_id === initialMember),
          ),
        );
      } else if (creating) {
        if (source) {
          const value = (await request(
            `/api/v1/assets/${encodeURIComponent(source)}`,
          )) as Asset;
          if (!active) return;
          setMembers([value]);
        }
      } else {
        const value = (await request(
          `/api/v1/series?limit=200&offset=${(page - 1) * 200}${listKind ? `&series_kind=${listKind}` : ''}`,
        )) as { assets: Asset[]; total: number };
        if (active) {
          setItems(value.assets);
          setTotal(value.total);
        }
      }
    };
    void load()
      .catch(() => {
        if (active) setError('シリーズを読み込めません。再試行してください。');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [id, creating, source, initialMember, page, listKind, retry]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Read the current draft only on initial load or an explicit search, never on draft changes.
  useEffect(() => {
    if (!editing || loading) return;
    let active = true;
    setCandidateLoading(true);
    setCandidateError('');
    void request('/api/v1/series/suggestions', {
      method: 'POST',
      body: JSON.stringify({
        kind,
        member_ids: members.map((a) => a.asset_id),
        source_id: source,
        editing_id: id || '',
        query,
        ...(groupIds.length > 0
          ? {
              group_id: groupIds.length === 1 ? groupIds[0] : groupIds,
            }
          : {}),
      }),
    })
      .then((value) => {
        if (active) setCandidates((value as { assets: Suggestion[] }).assets);
      })
      .catch(() => {
        if (active) {
          setCandidates([]);
          setCandidateError('候補を取得できません。再試行してください。');
        }
      })
      .finally(() => {
        if (active) setCandidateLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editing, loading, source, id, candidateSearch]);

  function reorder(position: number, delta: number) {
    setMembers((current) => {
      const next = [...current];
      [next[position], next[position + delta]] = [
        next[position + delta],
        next[position],
      ];
      return next;
    });
  }

  async function save() {
    if (busy) return;
    if (!name.trim() || members.length < 2) {
      setError('シリーズ名を入力し、作品を2件以上選択してください。');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const value = (await request(
        id ? `/api/v1/series/${id}` : '/api/v1/series',
        {
          method: id ? 'PATCH' : 'POST',
          body: JSON.stringify({
            name,
            kind,
            member_ids: members.map((a) => a.asset_id),
            version: series?.series_version,
          }),
        },
      )) as Series;
      navigate(`/assets/${value.asset_id}`);
    } catch (e) {
      setError(
        (e as { status?: number }).status === 409
          ? '構成または権限が変更されました。再読み込みして確認してください。'
          : '保存できません。作品の所有者・公開範囲・所属を確認してください。',
      );
    } finally {
      setBusy(false);
    }
  }

  async function toggleFavorite() {
    if (!series || busy) return;
    setBusy(true);
    setError('');
    try {
      await request(`/api/v1/assets/${series.asset_id}/favorite`, {
        method: series.is_favorite ? 'DELETE' : 'PUT',
      });
      setSeries({ ...series, is_favorite: !series.is_favorite });
    } catch {
      setError('お気に入りを保存できません。再試行してください。');
    } finally {
      setBusy(false);
    }
  }

  async function dissolve(target: Asset) {
    if (deleting.current.has(target.asset_id)) return;
    deleting.current.add(target.asset_id);
    setDeletingIds(new Set(deleting.current));
    setDeleteError('');
    try {
      const detail =
        series?.asset_id === target.asset_id
          ? series
          : ((await request(
              `/api/v1/series/${encodeURIComponent(target.asset_id)}`,
            )) as Series);
      if (!detail.editable) {
        setDeleteError('シリーズを削除できるのは所有者だけです。');
        return;
      }
      if (
        !confirm(
          `「${detail.filename}」を削除しますか？ 元のファイルは残ります。`,
        )
      )
        return;
      await request(`/api/v1/series/${encodeURIComponent(target.asset_id)}`, {
        method: 'DELETE',
      });
      if (id) navigate('/series');
      else if (items.length === 1 && page > 1)
        navigate(seriesListURL(page - 1));
      else setRetry((value) => value + 1);
    } catch {
      setDeleteError(
        'シリーズを削除できません。もう一度削除をお試しください。',
      );
    } finally {
      deleting.current.delete(target.asset_id);
      setDeletingIds(new Set(deleting.current));
    }
  }

  async function deleteMember(asset: Asset) {
    if (!confirm('この画像を削除しますか？')) return;
    setBusy(true);
    setError('');
    try {
      await request(`/api/v1/assets/${asset.asset_id}`, { method: 'DELETE' });
      if (kind === 'composite' && members.length <= 2) navigate('/library');
      else setRetry((v) => v + 1);
    } catch {
      setError('削除できません。再試行してください。');
    } finally {
      setBusy(false);
    }
  }

  const availableCandidates = candidates.filter(
    (asset) =>
      !members.some((member) => member.asset_id === asset.asset_id) &&
      (kind === 'collection' ||
        (asset.mime_type.startsWith('image/') &&
          !asset.series_kind &&
          !asset.composite_id)),
  );

  if (loading && (editing || id || !loaded))
    return <p role="status">読み込み中…</p>;
  if (error && !editing)
    return (
      <section role="alert">
        <p>{error}</p>
        <Button onClick={() => setRetry((v) => v + 1)}>再試行</Button>
        <Link to="/series">シリーズ一覧</Link>
      </section>
    );
  if (editing)
    return (
      <section className="series-page">
        <h1>{creating ? 'シリーズを作成' : 'シリーズを編集'}</h1>
        {error && (
          <p role="alert">
            {error}{' '}
            <Button onClick={() => setRetry((v) => v + 1)}>再読み込み</Button>
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="series-fields">
            <label>
              種類
              <select
                aria-label="種類"
                value={kind}
                disabled={!creating}
                onChange={(event) => {
                  setKind(event.target.value as typeof kind);
                }}
              >
                <option value="collection">通常シリーズ</option>
                <option
                  value="composite"
                  disabled={members.some(
                    (a) =>
                      !a.mime_type.startsWith('image/') ||
                      a.series_kind ||
                      a.composite_id,
                  )}
                >
                  一体型シリーズ
                </option>
              </select>
            </label>
            {kind === 'composite' && (
              <p>
                画像を1作品として表示します。タグ・キャラクター・レーティングは構成画像から集約されます。
              </p>
            )}
            <label>
              シリーズ名
              <input
                required
                maxLength={1024}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <div className="series-actions series-submit-actions">
              <Button type="submit">{busy ? '保存中…' : '保存'}</Button>
              <Link
                to={
                  id
                    ? `/series/${id}`
                    : source
                      ? `/assets/${source}`
                      : '/series'
                }
              >
                キャンセル
              </Link>
            </div>
            {!creating && series?.editable && (
              <div className="series-delete-actions">
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void dissolve(series)}
                >
                  {deletingIds.has(series.asset_id)
                    ? '削除中…'
                    : 'シリーズを削除'}
                </Button>
              </div>
            )}
            {deleteError && <p role="alert">{deleteError}</p>}
            <div className="series-editor">
              <section>
                <h2>選択済み（{members.length}）</h2>
                <ol className="series-members">
                  {members.map((asset, position) => (
                    <li key={asset.asset_id}>
                      <Thumbnail asset={asset} />
                      <span>{asset.filename}</span>
                      <div className="series-actions">
                        <Button
                          variant="outline"
                          type="button"
                          disabled={position === 0}
                          aria-label={`${asset.filename}を上へ`}
                          onClick={() => reorder(position, -1)}
                        >
                          上
                        </Button>
                        <Button
                          variant="outline"
                          type="button"
                          disabled={position === members.length - 1}
                          aria-label={`${asset.filename}を下へ`}
                          onClick={() => reorder(position, 1)}
                        >
                          下
                        </Button>
                        <Button
                          type="button"
                          onClick={() =>
                            setMembers((current) =>
                              current.filter(
                                (a) => a.asset_id !== asset.asset_id,
                              ),
                            )
                          }
                        >
                          外す
                        </Button>
                        {!creating && kind === 'composite' && (
                          <Button
                            type="button"
                            variant="destructive"
                            onClick={() => void deleteMember(asset)}
                          >
                            画像を削除
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
              <section>
                <h2>作品を追加</h2>
                <div className="series-candidate-search">
                  <label>
                    タイトルを検索
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                  </label>
                  <GroupScopeSelect
                    value={groupIds}
                    onChange={setGroupIds}
                    allowEmpty
                  />
                  <Button
                    type="button"
                    onClick={() => setCandidateSearch((value) => value + 1)}
                  >
                    再検索
                  </Button>
                </div>
                {candidateLoading ? (
                  <p role="status">候補を読み込み中…</p>
                ) : candidateError ? (
                  <p role="alert">
                    {candidateError}
                    <Button
                      type="button"
                      onClick={() => setCandidateSearch((value) => value + 1)}
                    >
                      再試行
                    </Button>
                  </p>
                ) : availableCandidates.length === 0 ? (
                  <p>追加できる作品がありません</p>
                ) : (
                  <ul className="series-members">
                    {availableCandidates.map((asset) => (
                      <li key={asset.asset_id}>
                        <Thumbnail asset={asset} />
                        <span>
                          {asset.filename}
                          {asset.reasons?.length ? (
                            <small>{asset.reasons.join('、')}</small>
                          ) : null}
                        </span>
                        <Button
                          type="button"
                          onClick={() => {
                            setMembers((current) => [...current, asset]);
                          }}
                        >
                          追加
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </fieldset>
        </form>
      </section>
    );
  if (series)
    return (
      <section className="series-page">
        <div className="series-actions">
          <h1>{series.filename}</h1>
          <FavoriteButton
            asset={series}
            busy={busy}
            onToggle={() => {
              void toggleFavorite();
            }}
          />
          <Link to="/series">シリーズ一覧</Link>
          {leaves.length > 0 && (
            <Button asChild>
              <Link
                to={`/assets/${series.asset_id}/view${initialMember ? location.search : ''}`}
              >
                順番に見る
              </Link>
            </Button>
          )}
          {series.editable && (
            <>
              <Link to={`/series/${series.asset_id}/edit`}>編集</Link>
              <Button
                disabled={deletingIds.has(series.asset_id)}
                onClick={() => void dissolve(series)}
              >
                シリーズを解除
              </Button>
            </>
          )}
        </div>
        {deleteError && <p role="alert">{deleteError}</p>}
        <p>
          {series.tags.join('、')} {series.characters?.join('、')}{' '}
          {series.rating}
        </p>
        <ol className="series-members">
          {series.members.map((asset) => (
            <li key={asset.asset_id}>
              <Thumbnail asset={asset} />
              <Link to={`/assets/${asset.asset_id}`}>{asset.filename}</Link>
            </li>
          ))}
        </ol>
        {viewing && leaves[index] && (
          <AssetViewer
            asset={{
              ...leaves[index],
              ...(leaves[index].asset_id === initialMember
                ? initialLocation
                : {}),
              is_favorite: series.is_favorite,
            }}
            continuous
            onFavorite={() => {
              void toggleFavorite();
            }}
            favoriteBusy={busy}
            hasPrevious={index > 0}
            hasNext={index < leaves.length - 1}
            onNavigate={(direction) => {
              const next = index + direction;
              setIndex(next);
              navigate(
                `/series/${series.asset_id}/view?member=${leaves[next].asset_id}`,
                { replace: true },
              );
            }}
            onClose={() => navigate(`/series/${series.asset_id}`)}
            navigationError=""
          />
        )}
      </section>
    );
  return (
    <section className="series-page">
      <div className="series-actions">
        <h1>シリーズ</h1>
        {!loading && items.length > 0 && (
          <Button asChild>
            <Link to="/series/new">シリーズを作成</Link>
          </Button>
        )}
      </div>
      <label className="series-list-kind" htmlFor="series-list-kind">
        種類{' '}
        <NativeSelect
          id="series-list-kind"
          aria-label="シリーズの種類"
          value={listKind}
          onChange={(event) => navigate(seriesListURL(1, event.target.value))}
        >
          <option value="">すべて</option>
          <option value="collection">通常シリーズ</option>
          <option value="composite">一体型シリーズ</option>
        </NativeSelect>
      </label>
      {loading && <p role="status">読み込み中…</p>}
      {deleteError && <p role="alert">{deleteError}</p>}
      {items.length === 0 ? (
        <div className="empty">
          <span className="empty-icon" aria-hidden="true">
            ▤
          </span>
          <h3>
            {listKind === 'collection'
              ? '通常シリーズがありません'
              : listKind === 'composite'
                ? '一体型シリーズがありません'
                : 'シリーズがありません'}
          </h3>
          <Button asChild>
            <Link to="/series/new">シリーズを作成</Link>
          </Button>
        </div>
      ) : (
        <ul className="series-members series-list">
          {items.map((asset) => (
            <li key={asset.asset_id}>
              <Thumbnail asset={asset} />
              <Link
                to={`/assets/${asset.asset_id}`}
                state={{ closeTo: location.pathname + location.search }}
              >
                {asset.filename}
              </Link>
              <small>
                {asset.series_kind === 'composite' ? '一体型' : '通常'}
              </small>
              <Button
                variant="destructive"
                disabled={deletingIds.has(asset.asset_id)}
                aria-label={`${asset.filename}のシリーズを削除`}
                onClick={() => void dissolve(asset)}
              >
                {deletingIds.has(asset.asset_id) ? '削除中…' : 'シリーズを削除'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="series-actions">
        {page > 1 && <Link to={seriesListURL(page - 1)}>前へ</Link>}
        {page * 200 < total && <Link to={seriesListURL(page + 1)}>次へ</Link>}
      </div>
    </section>
  );
}
