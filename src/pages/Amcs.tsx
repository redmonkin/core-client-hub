import { useState } from 'react';
import { Link } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { CalendarCheck, Loader2, Plus } from 'lucide-react';
import { AmcStatusBadge, HoursBar, hoursLeftLabel } from '@/components/amcs/AmcBits';
import { EmptyState } from '@/components/shared/EmptyState';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { PageHeader } from '@/components/shared/PageHeader';
import { RequirePermission } from '@/components/shared/RequirePermission';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { findRenewal, useAmcs, useAmcWork, type Amc } from '@/hooks/useAmcs';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { amcGroup, amcStatus, formatHours, summarizeAmc, type AmcGroup } from '@/lib/amc';
import { formatRupees } from '@/lib/leads';
import { cn } from '@/lib/utils';

const DESCRIPTION = 'Hours, renewals and extra work on your maintenance contracts';
const GROUPS: { id: AmcGroup; label: string }[] = [
  { id: 'running', label: 'Running' },
  { id: 'unsigned', label: 'Not signed' },
  { id: 'ended', label: 'Ended' },
];

function endsIn(date: string) {
  const days = differenceInCalendarDays(parseISO(date), new Date());
  if (days < 0) return `${-days} ${days === -1 ? 'day' : 'days'} ago`;
  if (days === 0) return 'today';
  if (days < 90) return `in ${days} ${days === 1 ? 'day' : 'days'}`;
  return `in ${Math.round(days / 30.4)} months`;
}

export default function Amcs() {
  const { can, canViewFinancials, loading: permLoading } = useWorkspaceUser();
  const { data: amcs = [], isLoading, error } = useAmcs();
  const canSeeWork = can('timesheets', 'read');
  const work = useAmcWork(amcs.flatMap((a) => a.project_id ?? []), canSeeWork);
  const [group, setGroup] = useState<AmcGroup>('running');

  if (permLoading || isLoading || work.isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!can('contracts', 'read')) {
    return (
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <PageHeader title="AMCs" description={DESCRIPTION} />
        <NoAccessState moduleLabel="contracts" />
      </div>
    );
  }

  const failure = error ?? work.error;
  const shown = amcs.filter((a) => amcGroup(a.status) === group);
  const describe = (amc: Amc) => {
    const summary = canSeeWork ? summarizeAmc(amc, work.data ?? [], amc.included_hours) : null;
    return { summary, status: amcStatus(amc, amc.included_hours, summary, !!findRenewal(amc, amcs)) };
  };

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title="AMCs"
        description={DESCRIPTION}
        actions={
          <RequirePermission module="contracts" action="create">
            <Button size="lg" asChild>
              <Link to="/contracts?new=amc"><Plus className="mr-2 h-4 w-4" />New AMC</Link>
            </Button>
          </RequirePermission>
        }
      />

      {failure ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Couldn't load your AMCs: {failure.message}
        </p>
      ) : amcs.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="No AMCs yet" description="Contracts with the type Annual Maintenance Contract appear here." />
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto" role="group" aria-label="Show">
            {GROUPS.map((g) => (
              <Button key={g.id} size="sm" variant={group === g.id ? 'secondary' : 'ghost'} aria-pressed={group === g.id} onClick={() => setGroup(g.id)} className="shrink-0">
                {g.label}
                <span className="ml-2 text-muted-foreground">{amcs.filter((a) => amcGroup(a.status) === g.id).length}</span>
              </Button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="py-12 text-center text-sm text-muted-foreground">No AMCs here</p>
          ) : (
            <Card>
              <ul className="divide-y">
                {shown.map((amc) => {
                  const { summary, status } = describe(amc);
                  return (
                    <li
                      key={amc.id}
                      className={cn(
                        'relative grid gap-x-6 gap-y-3 p-4 transition-colors hover:bg-muted/40 sm:p-5 lg:items-center',
                        canViewFinancials ? 'lg:grid-cols-[1.5fr_9rem_1.6fr_9rem_8rem]' : 'lg:grid-cols-[1.5fr_9rem_1.6fr_9rem]',
                      )}
                    >
                      <div className="min-w-0">
                        <Link to={`/contracts/${amc.id}`} className="font-semibold after:absolute after:inset-0 hover:text-primary">
                          {amc.client_name}
                        </Link>
                        <p className="truncate text-sm text-muted-foreground">{amc.project_name ?? 'No project linked'}</p>
                      </div>
                      <div><AmcStatusBadge status={status} /></div>
                      <div className="space-y-1.5 text-sm">
                        {summary === null ? (
                          <span className="text-muted-foreground">{amc.included_hours === null ? 'Hours not set' : `${formatHours(amc.included_hours)} a year`}</span>
                        ) : amc.included_hours === null ? (
                          <span className="text-muted-foreground">{formatHours(summary.used)} used, included hours not set</span>
                        ) : (
                          <>
                            <div className="flex justify-between gap-3">
                              <span className="font-medium tabular-nums">{summary.used} of {amc.included_hours}</span>
                              <span className={summary.left! < 0 ? 'text-destructive' : 'text-muted-foreground'}>{hoursLeftLabel(summary.left!)}</span>
                            </div>
                            <HoursBar used={summary.used} included={amc.included_hours} />
                          </>
                        )}
                        {summary !== null && summary.hoursToInvoice > 0 && (
                          <p className="font-medium text-destructive">{formatHours(summary.hoursToInvoice)} extra to invoice</p>
                        )}
                      </div>
                      <div className="text-sm">
                        <p className="font-medium">{format(parseISO(amc.end_date), 'd MMM yyyy')}</p>
                        <p className="text-muted-foreground">{endsIn(amc.end_date)}</p>
                      </div>
                      {canViewFinancials && (
                        <div className="text-sm lg:text-right">
                          <p className="font-medium tabular-nums">{formatRupees(amc.value)}</p>
                          <p className="text-muted-foreground">contract value</p>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
