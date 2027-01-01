import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import { LogoMark } from '@/components/ui/LogoMark';

interface Props {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthShell({ title, subtitle, children, footer }: Props) {
  return (
    <div className="flex min-h-screen flex-col items-center px-4 py-10 sm:justify-center">
      <div className="w-full max-w-sm">
        <Link to="/" className="mb-8 inline-flex items-center gap-2.5 text-slate-900 dark:text-zinc-100">
          <LogoMark className="h-8 w-8 shrink-0" />
          <span className="text-lg font-bold tracking-tight">Stocktify</span>
        </Link>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-hint">{subtitle}</p>}
        <div className="card card-body mt-6">{children}</div>
        <div className="mt-6 space-y-2 text-sm text-slate-500 dark:text-zinc-400">
          {footer}
          <p>
            不登入也能記帳，
            <Link to="/" className="font-semibold text-brand hover:underline">
              直接開始用
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export function AuthField({
  label,
  ...input
}: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block">
      <span className="label-caps mb-1.5 block">{label}</span>
      <input className="input" required {...input} />
    </label>
  );
}

export function AuthNotice({ tone, children }: { tone: 'info' | 'error'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={
        tone === 'error'
          ? 'rounded-xl bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300'
          : 'rounded-xl bg-brand/[0.07] px-3.5 py-2.5 text-sm text-slate-700 dark:bg-brand/20 dark:text-zinc-200'
      }
    >
      {children}
    </p>
  );
}
