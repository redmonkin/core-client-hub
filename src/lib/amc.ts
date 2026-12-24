// How an AMC's hours are counted. Included hours are per contract year,
// unused hours don't carry over, and work marked "Bill extra" is invoiced on
// top at the AMC's own rate.
import { addDays, addYears, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { getContractExpiryInfo } from '@/lib/contract-alerts';

export type WorkBilling = 'included' | 'extra';

export interface AmcContract {
  id: string;
  client_id: string;
  project_id: string | null;
  contract_type: string;
  status: string;
  start_date: string;
  end_date: string;
}

export interface AmcWork {
  id: string;
  project_id: string | null;
  task: string;
  owner: string;
  date: string;
  duration: number | null;
  status: string;
  billing: string;
  invoice_id: string | null;
}

const RUNNING = ['approved', 'active', 'pending-renewal'];
const OVER = ['ended', 'expired', 'rejected'];

export type AmcGroup = 'running' | 'unsigned' | 'ended';
export const amcGroup = (status: string): AmcGroup =>
  RUNNING.includes(status) ? 'running' : OVER.includes(status) ? 'ended' : 'unsigned';

const iso = (date: Date) => format(date, 'yyyy-MM-dd');
const todayIso = () => iso(new Date());
/** Rounds away floating point noise from adding quarter hours. */
const round = (hours: number) => Math.round(hours * 100) / 100;

export const formatHours = (hours: number) => `${round(hours)} ${round(hours) === 1 ? 'hour' : 'hours'}`;

/**
 * The contract year that covers today, as [from, to) dates. Contracts often end
 * on the anniversary itself; that day belongs to the renewal, not a new year.
 */
export function amcYear(contract: Pick<AmcContract, 'start_date' | 'end_date'>, today = todayIso()) {
  const start = parseISO(contract.start_date);
  let n = 0;
  while (iso(addYears(start, n + 1)) <= today && iso(addYears(start, n + 1)) < contract.end_date) n++;
  const nextYear = iso(addYears(start, n + 1));
  const to = contract.end_date >= nextYear ? nextYear : iso(addDays(parseISO(contract.end_date), 1));
  return { from: iso(addYears(start, n)), to };
}

/** The first day a renewal would cover. */
export function renewalStart(contract: Pick<AmcContract, 'start_date' | 'end_date'>) {
  const [, month, day] = contract.start_date.split('-');
  return contract.end_date.endsWith(`-${month}-${day}`) ? contract.end_date : iso(addDays(parseISO(contract.end_date), 1));
}

const isDone = (work: AmcWork) => (work.status === 'completed' || work.status === 'billed') && Number(work.duration) > 0;
const total = (work: AmcWork[]) => round(work.reduce((sum, w) => sum + Number(w.duration ?? 0), 0));

export function summarizeAmc(contract: AmcContract, allWork: AmcWork[], includedHours: number | null, today = todayIso()) {
  const year = amcYear(contract, today);
  const term = { from: contract.start_date, to: renewalStart(contract) };
  const within = ({ from, to }: { from: string; to: string }) =>
    allWork.filter((w) => contract.project_id !== null && w.project_id === contract.project_id && isDone(w) && w.date >= from && w.date < to);

  const work = within(year);
  const used = total(work.filter((w) => w.billing !== 'extra'));
  const extra = within(term).filter((w) => w.billing === 'extra');
  // Extra work from an earlier year still needs invoicing.
  const toInvoice = extra.filter((w) => w.invoice_id === null && w.status === 'completed');

  // A forecast from the first few weeks would mean little.
  const daysIn = differenceInCalendarDays(parseISO(today < year.to ? today : year.to), parseISO(year.from));
  const daysInYear = differenceInCalendarDays(parseISO(year.to), parseISO(year.from));
  const worked = total(work);
  const forecast = daysIn >= 90 && worked > 0 ? Math.round((worked / daysIn) * daysInYear) : null;

  return {
    year,
    work,
    used,
    left: includedHours === null ? null : round(includedHours - used),
    toInvoice,
    hoursToInvoice: total(toInvoice),
    forecast,
  };
}
export type AmcSummary = ReturnType<typeof summarizeAmc>;

export interface AmcStatus {
  label: string;
  tone: 'bad' | 'warn' | 'ok' | 'muted';
}

/** The one thing most worth knowing about an AMC. */
export function amcStatus(contract: AmcContract, includedHours: number | null, summary: AmcSummary | null, hasRenewal: boolean): AmcStatus {
  const group = amcGroup(contract.status);
  if (group === 'unsigned') return { label: 'Not signed yet', tone: 'muted' };
  if (group === 'ended') return { label: contract.status === 'rejected' ? 'Declined' : 'Ended', tone: 'muted' };
  if (summary?.left != null && summary.left < 0) return { label: 'Over hours', tone: 'bad' };
  const renewal = getContractExpiryInfo(contract.start_date, contract.end_date, contract.status);
  if (renewal && !hasRenewal) {
    return renewal.kind === 'renewal-overdue' ? { label: 'Renewal overdue', tone: 'bad' } : { label: 'Renewal due', tone: 'warn' };
  }
  if (includedHours === null) return { label: 'Add hours', tone: 'warn' };
  if (summary?.left != null && summary.left <= includedHours * 0.15) return { label: 'Low on hours', tone: 'warn' };
  return { label: 'On track', tone: 'ok' };
}
