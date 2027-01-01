import { cn } from '@/lib/cn';

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-slate-900/[0.06] dark:bg-white/[0.06]', className)} />;
}
