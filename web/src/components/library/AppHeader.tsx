import { type ReactNode, useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { prefetchPage } from '../../lib/pageModules';
import { Button } from '../ui/button';
import { ThemeToggle } from './ThemeToggle';

export function AppHeader({
  authenticated,
  onLogout,
  children,
  section = 'library',
  onSectionChange,
}: {
  children?: ReactNode;
  section?:
    | 'groups'
    | 'series'
    | 'library'
    | 'tags'
    | 'characters'
    | 'favorites'
    | 'recommendations';
  onSectionChange?: (
    section:
      | 'groups'
      | 'series'
      | 'library'
      | 'tags'
      | 'characters'
      | 'favorites'
      | 'recommendations',
  ) => void;
  authenticated: boolean;
  onLogout: () => void;
}) {
  const nav = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the active section changes.
  useEffect(() => {
    const element = nav.current;
    const active = element?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!element || !active) return;
    const viewport = element.getBoundingClientRect();
    const box = active.getBoundingClientRect();
    if (box.left < viewport.left || box.right > viewport.right) {
      element.scrollTo({
        left: element.scrollLeft + box.left - viewport.left - 12,
        behavior: 'auto',
      });
    }
  }, [section, authenticated]);

  return (
    <header className="app-header">
      <Link className="brand" to="/library" aria-label="OCMS ホーム">
        <span className="brand-mark" aria-hidden="true" />
        <span className="brand-name">OCMS</span>
      </Link>
      {authenticated && (
        <nav ref={nav} className="workspace-nav" aria-label="ワークスペース">
          {(
            [
              ['library', 'ライブラリ'],
              ['groups', 'グループ'],
              ['series', 'シリーズ'],
              ['tags', 'タグ'],
              ['characters', 'キャラクター'],
              ['favorites', 'お気に入り'],
              ['recommendations', 'おすすめ'],
            ] as const
          ).map(([id, label]) => (
            <Button key={id} variant="ghost" asChild>
              <Link
                to={`/${id}`}
                aria-current={section === id ? 'page' : undefined}
                onPointerEnter={() => prefetchPage(id)}
                onFocus={() => prefetchPage(id)}
                onClick={() => onSectionChange?.(id)}
              >
                {label}
              </Link>
            </Button>
          ))}
        </nav>
      )}
      <div className="header-actions">
        {authenticated && (
          <>
            {children}
            <Button
              variant="ghost"
              type="button"
              className="quiet"
              onClick={onLogout}
            >
              ログアウト
            </Button>
          </>
        )}
        <ThemeToggle />
      </div>
    </header>
  );
}
