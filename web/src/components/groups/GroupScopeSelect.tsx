import { useEffect, useId, useRef, useState } from 'react';

export type GroupOption = { group_id: string; name: string; builtin?: boolean };

function orderedGroups(ids: string[], groups: GroupOption[]): string[] {
  const order = groups.map((group) => group.group_id);
  return [...new Set(ids)].sort((a, b) => {
    const left = order.indexOf(a);
    const right = order.indexOf(b);
    if (left === right) return 0;
    if (left < 0) return 1;
    if (right < 0) return -1;
    return left - right;
  });
}

export function GroupScopeSelect({
  value,
  onChange,
  allowEmpty = false,
  groups: providedGroups,
}: {
  value: string[];
  onChange: (groupIds: string[]) => void;
  allowEmpty?: boolean;
  groups?: GroupOption[];
}) {
  const [groups, setGroups] = useState<GroupOption[]>(providedGroups ?? []);
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (providedGroups) {
      setGroups(providedGroups);
      return;
    }
    let active = true;
    void fetch('/api/v1/groups', { cache: 'no-store' })
      .then((response) => (response.ok ? response.json() : { groups: [] }))
      .then((data: { groups?: GroupOption[] }) => {
        if (active) setGroups(data.groups ?? []);
      })
      .catch(() => {
        if (active) setGroups([]);
      });
    return () => {
      active = false;
    };
  }, [providedGroups]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  function toggle(id: string, checked: boolean) {
    if (checked) {
      if (id === 'all') {
        onChange(['all']);
        return;
      }
      const next = value.filter((group) => group !== 'all');
      if (!next.includes(id)) next.push(id);
      onChange(orderedGroups(next, groups));
      return;
    }
    const next = value.filter((group) => group !== id);
    if (next.length === 0 && !allowEmpty) return;
    onChange(orderedGroups(next, groups));
  }

  const names = value.map(
    (id) => groups.find((group) => group.group_id === id)?.name ?? id,
  );
  const summary =
    names.length === 0
      ? 'すべてのグループ'
      : names.length <= 2
        ? names.join('、')
        : `${names[0]} ほか${names.length - 1}件`;

  return (
    <div className="group-scope" ref={container}>
      <button
        ref={trigger}
        type="button"
        className="group-scope-trigger"
        aria-label="対象グループ"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="group-scope-caption">対象グループ</span>
        <span className="group-scope-summary">{summary}</span>
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 16 16"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <fieldset className="group-scope-menu" id={menuId}>
          <legend className="visually-hidden">対象グループ</legend>
          {groups.length === 0 ? (
            <span className="group-scope-empty">グループがありません</span>
          ) : (
            groups.map((group) => (
              <label key={group.group_id} className="group-scope-option">
                <input
                  type="checkbox"
                  checked={value.includes(group.group_id)}
                  onChange={(event) =>
                    toggle(group.group_id, event.target.checked)
                  }
                />
                <span>{group.name}</span>
              </label>
            ))
          )}
        </fieldset>
      )}
    </div>
  );
}
