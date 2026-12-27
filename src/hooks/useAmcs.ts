import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { assertRowAffected } from '@/hooks/useTaskMutations';
import { withAmounts } from '@/lib/document-amounts';
import type { AmcContract, AmcWork, WorkBilling } from '@/lib/amc';

export interface Amc extends AmcContract {
  value: number;
  included_hours: number | null;
  /** Null without financial access, or when no rate is set. */
  extra_hour_rate: number | null;
  client_name: string;
  project_name: string | null;
}

// amc_rates comes back empty for anyone without financial access.
const AMC_SELECT =
  'id, client_id, project_id, contract_type, status, start_date, end_date, clients(client_name, company_name), projects(project_name), amc_terms(included_hours), amc_rates(extra_hour_rate)';

interface AmcRow extends AmcContract {
  clients: { client_name: string; company_name: string | null } | null;
  projects: { project_name: string } | null;
  amc_terms: { included_hours: number } | null;
  amc_rates: { extra_hour_rate: number } | null;
}

export function useAmcs() {
  const { workspaceUserId } = useWorkspaceUser();
  return useQuery({
    queryKey: ['contracts', 'amc', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contracts')
        .select(AMC_SELECT)
        .eq('contract_type', 'amc')
        .order('end_date', { ascending: true });
      if (error) throw error;
      const rows = await withAmounts('contracts', data as unknown as AmcRow[]);
      return rows.map(({ clients, projects, amc_terms, amc_rates, ...row }): Amc => ({
        ...row,
        client_name: clients?.company_name || clients?.client_name || 'Unknown client',
        project_name: projects?.project_name ?? null,
        included_hours: amc_terms ? Number(amc_terms.included_hours) : null,
        extra_hour_rate: amc_rates ? Number(amc_rates.extra_hour_rate) : null,
      }));
    },
    enabled: !!workspaceUserId,
  });
}

const PAGE = 1000;

/** Finished work on the given projects, newest first. */
export function useAmcWork(projectIds: string[], enabled = true) {
  const ids = [...new Set(projectIds)].sort();
  return useQuery({
    queryKey: ['timesheets', 'amc', ids],
    queryFn: async () => {
      const rows: AmcWork[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('timesheets')
          .select('id, project_id, task, owner, date, duration, status, billing, invoice_id')
          .in('project_id', ids)
          .in('status', ['completed', 'billed'])
          .order('date', { ascending: false })
          .order('id')
          .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < PAGE) return rows;
      }
    },
    enabled: enabled && ids.length > 0,
  });
}

/** The renewal already drafted or sent for an AMC, if there is one. */
export const findRenewal = (amc: AmcContract, amcs: Amc[]) =>
  amcs.find((other) => other.id !== amc.id && other.client_id === amc.client_id && other.project_id === amc.project_id
    && other.start_date > amc.start_date && other.status !== 'rejected');

export interface AmcTermsInput {
  included_hours: string;
  extra_hour_rate: string;
}

/** Saves what's agreed. An empty field clears it; the rate needs financial access. */
export async function saveAmcTerms(contractId: string, ownerId: string, terms: AmcTermsInput, canViewFinancials: boolean) {
  const key = { contract_id: contractId, user_id: ownerId };
  const hours = await (terms.included_hours
    ? supabase.from('amc_terms').upsert({ ...key, included_hours: Number(terms.included_hours) })
    : supabase.from('amc_terms').delete().eq('contract_id', contractId));
  if (hours.error) throw hours.error;
  if (!canViewFinancials) return;
  const rate = await (terms.extra_hour_rate
    ? supabase.from('amc_rates').upsert({ ...key, extra_hour_rate: Number(terms.extra_hour_rate) })
    : supabase.from('amc_rates').delete().eq('contract_id', contractId));
  if (rate.error) throw rate.error;
}

export function useAmcMutations() {
  const queryClient = useQueryClient();
  const { workspaceUserId, canViewFinancials } = useWorkspaceUser();

  const saveTerms = useMutation({
    mutationFn: ({ contractId, terms }: { contractId: string; terms: AmcTermsInput }) =>
      saveAmcTerms(contractId, workspaceUserId!, terms, canViewFinancials),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['contracts'] });
      toast.success('AMC updated');
    },
    onError: (error: Error) => toast.error("Couldn't update the AMC: " + error.message),
  });

  const setBilling = useMutation({
    mutationFn: async ({ id, billing }: { id: string; billing: WorkBilling }) => {
      // Work that's already on an invoice stays as it was billed.
      const { data, error } = await supabase.from('timesheets').update({ billing }).eq('id', id).is('invoice_id', null).select('id');
      if (error) throw error;
      assertRowAffected(data);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['timesheets'] }),
    onError: (error: Error) => toast.error("Couldn't change that: " + error.message),
  });

  return { saveTerms, setBilling };
}
