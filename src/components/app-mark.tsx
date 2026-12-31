import { cn } from '@/lib/cn';

type AppMarkProps = {
  className?: string;
  decorative?: boolean;
};

export function AppMark({ className, decorative = false }: AppMarkProps) {
  return (
    <span
      className={cn('app-mark inline-block size-[34px] shrink-0', className)}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : 'Workspace Plus'}
    />
  );
}
