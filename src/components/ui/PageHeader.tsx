import type { ReactNode } from 'react';

export function PageHeader({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** 右側操作 */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {hint && <p className="page-hint">{hint}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
