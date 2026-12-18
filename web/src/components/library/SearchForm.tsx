import type { Mode } from '../../lib/assets';
import { type GroupOption, GroupScopeSelect } from '../groups/GroupScopeSelect';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { NativeSelect } from '../ui/native-select';

export function SearchForm({
  query,
  mode,
  groupIds,
  groups,
  allowEmptyGroups = false,
  searching,
  onQueryChange,
  onModeChange,
  onGroupIdsChange,
  onSearch,
}: {
  query: string;
  mode: Mode;
  groupIds: string[];
  groups?: GroupOption[];
  allowEmptyGroups?: boolean;
  searching: boolean;
  onQueryChange: (query: string) => void;
  onModeChange: (mode: Mode) => void;
  onGroupIdsChange: (groupIds: string[]) => void;
  onSearch: () => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: The search landmark is also a submitting form.
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch();
      }}
    >
      <div className="search-field">
        <span aria-hidden="true">
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
        </span>
        <Input
          type="search"
          aria-label="検索クエリ"
          placeholder="ファイルを検索"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
      </div>
      <NativeSelect
        className="search-options"
        aria-label="検索方法"
        value={mode}
        onChange={(e) => onModeChange(e.target.value as Mode)}
      >
        <option value="keyword">キーワード</option>
        <option value="semantic">意味</option>
        <option value="hybrid">キーワード＋意味</option>
      </NativeSelect>
      <GroupScopeSelect
        value={groupIds}
        onChange={onGroupIdsChange}
        allowEmpty={allowEmptyGroups}
        groups={groups}
      />
      <Button variant="outline" type="submit">
        {searching ? '検索中…' : '検索'}
      </Button>
    </form>
  );
}
