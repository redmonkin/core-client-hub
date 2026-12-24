import { useState } from 'react';
import { Link } from 'react-router-dom';
import { format, parseISO, subDays } from 'date-fns';
import { Loader2, Receipt, RefreshCw } from 'lucide-react';
import { AmcTermsFields } from '@/components/amcs/AmcTermsFields';
import { HoursBar, hoursLeftLabel } from '@/components/amcs/AmcBits';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { findRenewal, useAmcMutations, useAmcs, useAmcWork, type AmcTermsInput } from '@/hooks/useAmcs';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { amcGroup, formatHours, summarizeAmc, type AmcWork, type WorkBilling } from '@/lib/amc';
import { formatRupees } from '@/lib/leads';
import { cn } from '@/lib/utils';

const SHOWN = 8;
const day = (date: string) => format(parseISO(date), 'd MMM yyyy');

function BillingChoice({ work, disabled, onChange }: { work: AmcWork; disabled: boolean; onChange: (billing: WorkBilling) => void }) {
  if (work.invoice_id) {
    return <span className="text-sm text-muted-foreground">Extra, invoiced</span>;
  }
  const options: { id: WorkBilling; label: string }[] = [{ id: 'included', label: 'Included' }, { id: 'extra', label: 'Bill extra' }];
  return (
    <div role="group" aria-label={`How to bill ${work.task}`} className="flex shrink-0 overflow-hidden rounded-md border">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={work.billing === option.id}
          disabled={disabled}
          onClick={() => work.billing !== option.id && onChange(option.id)}
          className={cn(
            'h-9 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60',
            work.billing === option.id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Hours, extra work and renewal for one AMC, on its contract page. */
export function AmcPanel({ contractId }: { contractId: string }) {
  const { can, canViewFinancials } = useWorkspaceUser();
  const { data: amcs = [], isLoading, error } = useAmcs();
  const amc = amcs.find((a) => a.id === contractId);
  const canSeeWork = can('timesheets', 'read');
  const workQuery = useAmcWork(amc?.project_id ? [amc.project_id] : [], canSeeWork);
  const { saveTerms, setBilling } = useAmcMutations();
  const [isEditing, setIsEditing] = useState(false);
  const [terms, setTerms] = useState<AmcTermsInput>({ included_hours: '', extra_hour_rate: '' });
  const [showAll, setShowAll] = useState(false);

  if (error || workQuery.error) {
    return (
      <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive lg:col-span-2">
        Couldn't load the AMC hours: {(error ?? workQuery.error)!.message}
      </p>
    );
  }
  if (isLoading || workQuery.isLoading) {
    return (
      <Card className="lg:col-span-2">
        <CardContent className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></CardContent>
      </Card>
    );
  }
  if (!amc) return null;

  const included = amc.included_hours;
  const summary = summarizeAmc(amc, workQuery.data ?? [], included);
  const renewal = findRenewal(amc, amcs);
  const isRunning = amcGroup(amc.status) === 'running';
  const canEdit = can('contracts', 'update');
  const canInvoice = canViewFinancials && can('invoices', 'create') && can('timesheets', 'update');
  const shownWork = showAll ? summary.work : summary.work.slice(0, SHOWN);
  const over = summary.left !== null && summary.left < 0 ? -summary.left : 0;

  const openTerms = () => {
    setTerms({ included_hours: included?.toString() ?? '', extra_hour_rate: amc.extra_hour_rate?.toString() ?? '' });
    setIsEditing(true);
  };

  return (
    <div className="space-y-6 lg:col-span-2">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
          <div className="space-y-1">
            <CardTitle className="text-base">Hours this year</CardTitle>
            <p className="text-sm text-muted-foreground">
              {day(summary.year.from)} to {format(subDays(parseISO(summary.year.to), 1), 'd MMM yyyy')}
            </p>
          </div>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={openTerms}>
              {included === null ? 'Add hours' : 'Edit terms'}
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-5">
          {!canSeeWork ? (
            <p className="text-sm text-muted-foreground">
              {included !== null && `${formatHours(included)} included a year. `}You need access to tasks to see the hours used.
            </p>
          ) : (
            <>
              <div className="space-y-3">
                <p className="text-2xl font-semibold tabular-nums">
                  {included === null ? formatHours(summary.used) : `${summary.used} of ${formatHours(included)}`}
                </p>
                {included === null ? (
                  <p className="text-sm text-muted-foreground">Add the included hours to see what's left.</p>
                ) : (
                  <>
                    <HoursBar used={summary.used} included={included} />
                    <p className={cn('text-sm font-medium', over ? 'text-destructive' : 'text-muted-foreground')}>
                      {hoursLeftLabel(summary.left!)}
                      {over > 0 && '. Mark work as “Bill extra” below to invoice it.'}
                    </p>
                  </>
                )}
                {canViewFinancials && (
                  <p className="text-sm text-muted-foreground">
                    {amc.extra_hour_rate === null ? 'No rate set for extra hours.' : `Extra hours are ${formatRupees(amc.extra_hour_rate)} an hour.`}
                  </p>
                )}
              </div>

              {amc.project_id === null ? (
                <p className="text-sm text-muted-foreground">
                  This AMC isn't linked to a project, so there's no logged time to count.
                </p>
              ) : summary.work.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No completed work this year. <Link to={`/projects/${amc.project_id}`} className="font-medium text-primary hover:underline">Log time on the project</Link>
                </p>
              ) : (
                <div>
                  <ul className="divide-y border-t">
                    {shownWork.map((work) => (
                      <li key={work.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                        <div className="min-w-[12rem] flex-1">
                          <p className="text-sm font-medium">{work.task}</p>
                          <p className="text-sm text-muted-foreground">{day(work.date)}, {formatHours(Number(work.duration))}</p>
                        </div>
                        <BillingChoice
                          work={work}
                          disabled={!can('timesheets', 'update') || setBilling.isPending}
                          onChange={(billing) => setBilling.mutate({ id: work.id, billing })}
                        />
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {summary.work.length > SHOWN && (
                      <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)}>
                        {showAll ? 'Show fewer' : `Show all ${summary.work.length}`}
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" asChild><Link to={`/projects/${amc.project_id}`}>Log time on the project</Link></Button>
                  </div>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {summary.hoursToInvoice > 0 && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
            <div>
              <p className="font-semibold">{formatHours(summary.hoursToInvoice)} extra to invoice</p>
              {canViewFinancials && (
                <p className="text-sm text-muted-foreground">
                  {amc.extra_hour_rate === null
                    ? 'Set a rate for extra hours first.'
                    : `${formatRupees(summary.hoursToInvoice * amc.extra_hour_rate)} at ${formatRupees(amc.extra_hour_rate)} an hour`}
                </p>
              )}
            </div>
            {canInvoice && amc.extra_hour_rate !== null && (
              <Button asChild>
                <Link to={`/accounts?contractId=${amc.id}&extraHours=1`}><Receipt className="mr-2 h-4 w-4" />Create invoice</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {isRunning && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="min-w-[14rem] flex-1">
              <p className="font-semibold">Ends {day(amc.end_date)}</p>
              <p className="text-sm text-muted-foreground">
                {summary.forecast !== null
                  ? `At this pace they'll need about ${formatHours(summary.forecast)} this year${included !== null && summary.forecast > included ? `, more than the ${included} included` : ''}.`
                  : "There isn't enough logged work yet to suggest hours for the renewal."}
              </p>
            </div>
            {renewal ? (
              <Button variant="outline" asChild><Link to={`/contracts/${renewal.id}`}>View renewal</Link></Button>
            ) : can('contracts', 'create') ? (
              <Button variant="outline" asChild>
                <Link to={`/contracts?renew=${amc.id}`}><RefreshCw className="mr-2 h-4 w-4" />Start renewal</Link>
              </Button>
            ) : null}
          </CardContent>
        </Card>
      )}

      <Dialog open={isEditing} onOpenChange={setIsEditing}>
        <DialogContent className="sm:max-w-lg">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveTerms.mutate({ contractId: amc.id, terms }, { onSuccess: () => setIsEditing(false) });
            }}
          >
            <DialogHeader>
              <DialogTitle>AMC terms</DialogTitle>
              <DialogDescription>For your own tracking. This doesn't change the contract your client signed.</DialogDescription>
            </DialogHeader>
            <AmcTermsFields value={terms} onChange={setTerms} canViewFinancials={canViewFinancials} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsEditing(false)}>Cancel</Button>
              <Button type="submit" disabled={saveTerms.isPending}>{saveTerms.isPending ? 'Saving...' : 'Save'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
