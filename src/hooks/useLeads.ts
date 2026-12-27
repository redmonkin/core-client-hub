import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import type { TablesUpdate } from '@/integrations/supabase/types';
import { useAuth } from '@/hooks/useAuth';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import type { Lead, LeadStage } from '@/lib/leads';

// lead_amounts comes back empty for anyone without financial access.
const LEAD_SELECT = '*, lead_amounts(expected_value)';

type LeadRow = Omit<Lead, 'value'> & { lead_amounts: { expected_value: number } | null };

const toLead = ({ lead_amounts, ...row }: LeadRow): Lead => ({
  ...row,
  value: lead_amounts ? Number(lead_amounts.expected_value) : null,
});

export function useLeads() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['leads'],
    queryFn: async () => {
      const { data, error } = await supabase.from('leads').select(LEAD_SELECT).order('created_at', { ascending: false });
      if (error) throw error;
      return (data as unknown as LeadRow[]).map(toLead);
    },
    enabled: !!user,
  });
}

export function useLead(id: string | undefined) {
  return useQuery({
    queryKey: ['leads', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('leads').select(LEAD_SELECT).eq('id', id!).maybeSingle();
      if (error) throw error;
      return data ? toLead(data as unknown as LeadRow) : null;
    },
    enabled: !!id,
  });
}

export interface LeadFormValues {
  title: string;
  contact_name: string;
  company_name: string;
  email: string;
  phone: string;
  source: string;
  project_type: string;
  details: string;
  value: string;
  next_step: string;
  next_step_date: string;
}

export function useLeadMutations() {
  const queryClient = useQueryClient();
  const { workspaceUserId, canViewFinancials } = useWorkspaceUser();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['leads'] });

  const save = useMutation({
    mutationFn: async ({ id, values }: { id?: string; values: LeadFormValues }) => {
      const text = (value: string) => value.trim() || null;
      const row = {
        title: values.title.trim(),
        contact_name: values.contact_name.trim(),
        company_name: text(values.company_name),
        email: text(values.email),
        phone: text(values.phone),
        source: values.source,
        project_type: values.project_type,
        details: text(values.details),
        next_step: text(values.next_step),
        next_step_date: text(values.next_step) ? values.next_step_date || null : null,
      };
      let leadId = id;
      if (leadId) {
        const { data, error } = await supabase.from('leads').update(row).eq('id', leadId).select('id');
        if (error) throw error;
        if (!data?.length) throw new Error("you don't have permission to edit this lead");
      } else {
        leadId = crypto.randomUUID();
        const { error } = await supabase.from('leads').insert({ id: leadId, user_id: workspaceUserId!, ...row });
        if (error) throw error;
      }
      if (canViewFinancials && (id || values.value)) {
        const { error } = await supabase
          .from('lead_amounts')
          .upsert({ lead_id: leadId, user_id: workspaceUserId!, expected_value: Number(values.value) || 0 });
        if (error) {
          // The lead itself is saved, so don't invite a second attempt that duplicates it.
          console.error('Error saving lead value:', error);
          toast.warning("The lead was saved, but its value wasn't. Edit the lead to add it again.");
        }
      }
      return leadId;
    },
    onSuccess: (_, { id }) => {
      refresh();
      toast.success(id ? 'Lead updated' : 'Lead added');
    },
    onError: (error) => toast.error('Failed to save lead: ' + error.message),
  });

  const update = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: TablesUpdate<'leads'> }) => {
      const { data, error } = await supabase.from('leads').update(changes).eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error("you don't have permission to edit this lead");
    },
    // Show the move straight away; the refetch corrects it if the save fails.
    onMutate: async ({ id, changes }) => {
      await queryClient.cancelQueries({ queryKey: ['leads'] });
      queryClient.setQueryData<Lead[]>(['leads'], (leads) =>
        leads?.map((lead) => (lead.id === id ? { ...lead, ...changes, stage: (changes.stage as LeadStage) ?? lead.stage } : lead)),
      );
    },
    onError: (error) => toast.error('Failed to update lead: ' + error.message),
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('leads').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data?.length) throw new Error("you don't have permission to delete this lead");
    },
    onSuccess: () => {
      refresh();
      toast.success('Lead deleted');
    },
    onError: (error) => toast.error('Failed to delete lead: ' + error.message),
  });

  /** Creates (or finds) the client record; with `win`, the project too. */
  const convert = useMutation({
    mutationFn: async ({ id, win, projectName }: { id: string; win: boolean; projectName?: string }) => {
      const { data, error } = await supabase.rpc('convert_lead', { _lead_id: id, _win: win, _project_name: projectName });
      if (error) throw error;
      return data[0];
    },
    onSuccess: () => {
      refresh();
      for (const key of ['clients', 'projects', 'project-counts', 'proposals']) queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (error: { code?: string; message: string }) =>
      toast.error(
        error.code === '42501'
          ? 'You need permission to create clients and projects to do this.'
          : 'Failed to set up the client: ' + error.message,
      ),
  });

  return { save, update, remove, convert };
}
