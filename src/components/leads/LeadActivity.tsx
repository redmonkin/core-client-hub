import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ArrowRight, Check, Loader2, Mail, Phone, StickyNote, Users, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import type { Lead } from '@/lib/leads';

const KINDS: Record<string, { label: string; icon: LucideIcon }> = {
  note: { label: 'Note', icon: StickyNote },
  call: { label: 'Call', icon: Phone },
  email: { label: 'Email', icon: Mail },
  meeting: { label: 'Meeting', icon: Users },
  step: { label: 'Done', icon: Check },
  stage: { label: 'Stage', icon: ArrowRight },
};
const LOGGABLE = ['note', 'call', 'email', 'meeting'];

export function useLogActivity(leadId: string) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { workspaceUserId } = useWorkspaceUser();
  return useMutation({
    mutationFn: async ({ kind, content }: { kind: string; content: string }) => {
      const { error } = await supabase
        .from('lead_activities')
        .insert({ lead_id: leadId, user_id: workspaceUserId!, author_id: user!.id, kind, content });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['lead-activities', leadId] }),
    onError: (error) => toast.error('Failed to save: ' + error.message),
  });
}

export function LeadActivity({ lead }: { lead: Lead }) {
  const { user } = useAuth();
  const { can } = useWorkspaceUser();
  const log = useLogActivity(lead.id);
  const [kind, setKind] = useState('note');
  const [content, setContent] = useState('');

  const { data: activities = [], isLoading } = useQuery({
    // Refetched when the lead changes, since a move adds its own entry.
    queryKey: ['lead-activities', lead.id, lead.updated_at],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('lead_activities')
        .select('*')
        .eq('lead_id', lead.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    placeholderData: (previous) => previous,
  });

  const { data: roster = [] } = useQuery({
    queryKey: ['team-roster', user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_team_roster');
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!user,
  });
  const nameOf = (id: string | null) => {
    if (!id) return null;
    if (id === user?.id) return 'You';
    const member = roster.find((m) => m.user_id === id);
    return member?.full_name || member?.email || null;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    log.mutate({ kind, content: content.trim() }, { onSuccess: () => setContent('') });
  };

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-lg">Activity</CardTitle></CardHeader>
      <CardContent className="space-y-5">
        {can('leads', 'update') && (
          <form onSubmit={handleSubmit} className="space-y-2">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Type of activity">
              {LOGGABLE.map((id) => {
                const { label, icon: Icon } = KINDS[id];
                return (
                  <Button key={id} type="button" size="sm" variant={kind === id ? 'secondary' : 'ghost'} aria-pressed={kind === id} onClick={() => setKind(id)}>
                    <Icon className="mr-1.5 h-4 w-4" />{label}
                  </Button>
                );
              })}
            </div>
            <Textarea aria-label="What happened" value={content} onChange={(e) => setContent(e.target.value)} rows={3}
              placeholder={kind === 'note' ? 'Write a note' : `What came out of the ${KINDS[kind].label.toLowerCase()}?`} />
            <div className="flex justify-end">
              <Button type="submit" size="sm" disabled={!content.trim() || log.isPending}>
                {log.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
              </Button>
            </div>
          </form>
        )}
        <ol className="space-y-4">
          {activities.map((activity) => {
            const { label, icon: Icon } = KINDS[activity.kind] ?? KINDS.note;
            const who = nameOf(activity.author_id);
            return (
              <li key={activity.id} className="flex gap-3">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted"><Icon className="h-3.5 w-3.5 text-muted-foreground" aria-label={label} /></span>
                <div className="min-w-0">
                  <p className="whitespace-pre-wrap break-words text-sm">{activity.content}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {who ? `${who}, ` : ''}{format(new Date(activity.created_at), 'd MMM yyyy, h:mm a')}
                  </p>
                </div>
              </li>
            );
          })}
          <li className="flex gap-3">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted"><Mail className="h-3.5 w-3.5 text-muted-foreground" /></span>
            <div>
              <p className="text-sm">{lead.source === 'portfolio' ? 'Enquiry received from your portfolio' : 'Lead added'}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{format(new Date(lead.created_at), 'd MMM yyyy, h:mm a')}</p>
            </div>
          </li>
        </ol>
        {isLoading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </CardContent>
    </Card>
  );
}
