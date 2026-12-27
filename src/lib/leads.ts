import { format } from 'date-fns';
import type { Tables } from '@/integrations/supabase/types';

export type LeadStage = 'new' | 'contacted' | 'discovery' | 'proposal' | 'negotiation' | 'won' | 'lost';

/** The stages a lead moves through by hand. Won and lost have their own actions. */
export const OPEN_STAGES = [
  { id: 'new', label: 'New', chance: 0.1 },
  { id: 'contacted', label: 'Contacted', chance: 0.2 },
  { id: 'discovery', label: 'Discovery', chance: 0.4 },
  { id: 'proposal', label: 'Proposal sent', chance: 0.6 },
  { id: 'negotiation', label: 'Negotiation', chance: 0.8 },
] as const satisfies readonly { id: LeadStage; label: string; chance: number }[];

export const STAGE_LABELS: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  discovery: 'Discovery',
  proposal: 'Proposal sent',
  negotiation: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
};

export const LEAD_SOURCES: Record<string, string> = {
  portfolio: 'Portfolio form',
  referral: 'Referral',
  'past-client': 'Past client',
  website: 'Website',
  social: 'Social media',
  whatsapp: 'WhatsApp',
  other: 'Other',
};

export const PROJECT_TYPES: Record<string, string> = {
  'one-time': 'One-time',
  amc: 'AMC',
  retainer: 'Retainer',
  hourly: 'Hourly',
};

export type Lead = Omit<Tables<'leads'>, 'stage'> & {
  stage: LeadStage;
  /** null without financial access, or when no value was entered. */
  value: number | null;
};

export const isOpen = (lead: Lead) => lead.stage !== 'won' && lead.stage !== 'lost';

export const chanceOf = (stage: LeadStage) => OPEN_STAGES.find((s) => s.id === stage)?.chance ?? 0;

export const formatRupees = (amount: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);

/** Today in the user's own time zone, comparable with a date column. */
export const today = () => format(new Date(), 'yyyy-MM-dd');

/** Open leads with nothing planned, or something planned for today or earlier. */
export const needsAttention = (lead: Lead) =>
  isOpen(lead) && (!lead.next_step || (!!lead.next_step_date && lead.next_step_date <= today()));

export function dueLabel(date: string | null): string {
  if (!date) return 'No date';
  const now = today();
  if (date === now) return 'Today';
  const text = format(new Date(`${date}T00:00:00`), 'd MMM');
  return date < now ? `Overdue since ${text}` : text;
}
