import { Button } from '../ui/button';

function Chevron({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={direction === 'left' ? 'M15 18 9 12l6-6' : 'M9 6l6 6-6 6'} />
    </svg>
  );
}

export function PageNavigation({
  page,
  total,
  label,
  onChange,
}: {
  page: number;
  total: number;
  label: string;
  onChange: (page: number) => void;
}) {
  return (
    <nav className="pdf-navigation" aria-label={`${label}ページ操作`}>
      <Button
        variant="ghost"
        aria-label={`前の${label}ページ`}
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <Chevron direction="left" />
      </Button>
      <span aria-live="polite">
        {page} / {total} ページ
      </span>
      <Button
        variant="ghost"
        aria-label={`次の${label}ページ`}
        disabled={page >= total}
        onClick={() => onChange(page + 1)}
      >
        <Chevron direction="right" />
      </Button>
    </nav>
  );
}
