import { Badge } from '@/components/ui/badge';
import { formatHours, type AmcStatus } from '@/lib/amc';
import { cn } from '@/lib/utils';

const TONES: Record<AmcStatus['tone'], string> = {
  bad: 'border-transparent bg-destructive/10 text-destructive',
  warn: 'border-transparent bg-amber-500/15 text-amber-800 dark:text-amber-400',
  ok: 'border-transparent bg-green-500/10 text-green-700 dark:text-green-400',
  muted: 'border-transparent bg-muted text-muted-foreground',
};

export function AmcStatusBadge({ status }: { status: AmcStatus }) {
  return <Badge variant="outline" className={cn('whitespace-nowrap', TONES[status.tone])}>{status.label}</Badge>;
}

export function HoursBar({ used, included, className }: { used: number; included: number; className?: string }) {
  const over = used > included;
  return (
    <div
      role="meter"
      aria-label="Included hours used"
      aria-valuemin={0}
      aria-valuemax={included}
      aria-valuenow={Math.min(used, included)}
      aria-valuetext={`${used} of ${formatHours(included)}`}
      className={cn('h-2 overflow-hidden rounded-full bg-muted', className)}
    >
      <div className={cn('h-full rounded-full', over ? 'bg-destructive' : 'bg-primary')} style={{ width: `${Math.min(100, (used / included) * 100)}%` }} />
    </div>
  );
}

export const hoursLeftLabel = (left: number) =>
  left < 0 ? `${formatHours(-left)} over` : left === 0 ? 'All included hours used' : `${formatHours(left)} left`;
