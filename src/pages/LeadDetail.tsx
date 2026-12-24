import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Check, FileText, Loader2, MessageCircle, Paperclip, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { StatusBadge, type StatusType } from '@/components/shared/StatusBadge';
import { WonLeadDialog, LostLeadDialog } from '@/components/leads/CloseLeadDialogs';
import { LeadActivity, useLogActivity } from '@/components/leads/LeadActivity';
import { LeadFormDialog } from '@/components/leads/LeadFormDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useLead, useLeadMutations } from '@/hooks/useLeads';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { LEAD_SOURCES, OPEN_STAGES, PROJECT_TYPES, STAGE_LABELS, dueLabel, formatRupees, isOpen, needsAttention, type Lead } from '@/lib/leads';
import { cn } from '@/lib/utils';

/** Opens WhatsApp with the number filled in. Ten-digit numbers are taken as Indian. */
function whatsAppUrl(phone: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 10) return null;
  return `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}`;
}

function NextStepCard({ lead, canUpdate }: { lead: Lead; canUpdate: boolean }) {
  const { update } = useLeadMutations();
  const log = useLogActivity(lead.id);
  const [step, setStep] = useState('');
  const [date, setDate] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const showForm = canUpdate && (isEditing || !lead.next_step);

  useEffect(() => {
    setStep(lead.next_step ?? '');
    setDate(lead.next_step_date ?? '');
    setIsEditing(false);
  }, [lead.id, lead.next_step, lead.next_step_date]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    update.mutate({ id: lead.id, changes: { next_step: step.trim() || null, next_step_date: step.trim() ? date || null : null } }, { onSuccess: () => setIsEditing(false) });
  };
  const handleDone = () => {
    log.mutate({ kind: 'step', content: lead.next_step! }, {
      onSuccess: () => update.mutate({ id: lead.id, changes: { next_step: null, next_step_date: null } }),
    });
  };

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-lg">Next step</CardTitle></CardHeader>
      <CardContent>
        {showForm ? (
          <form onSubmit={handleSave} className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="Next step" value={step} onChange={(e) => setStep(e.target.value)} placeholder="e.g. Call to agree the scope" maxLength={255} className="flex-1" />
            <Input aria-label="Due date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="sm:w-44" />
            <Button type="submit" disabled={!step.trim() || update.isPending}>Save</Button>
            {isEditing && <Button type="button" variant="ghost" onClick={() => setIsEditing(false)}>Cancel</Button>}
          </form>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{lead.next_step || 'Nothing planned'}</p>
              {lead.next_step && <p className={cn('mt-0.5 text-sm', needsAttention(lead) ? 'font-medium text-destructive' : 'text-muted-foreground')}>{dueLabel(lead.next_step_date)}</p>}
            </div>
            {canUpdate && lead.next_step && (
              <>
                <Button variant="outline" size="sm" onClick={() => setIsEditing(true)}>Change</Button>
                <Button size="sm" onClick={handleDone} disabled={log.isPending || update.isPending}><Check className="mr-1.5 h-4 w-4" />Done</Button>
              </>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function LeadDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can, canViewFinancials, loading: permLoading } = useWorkspaceUser();
  const { data: lead, isLoading } = useLead(id);
  const { update, remove, convert } = useLeadMutations();
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [wonLead, setWonLead] = useState<Lead | null>(null);
  const [lostLead, setLostLead] = useState<Lead | null>(null);

  const { data: proposals = [] } = useQuery({
    queryKey: ['proposals', 'lead', id],
    queryFn: async () => {
      const { data, error } = await supabase.from('proposals').select('id, title, status').eq('lead_id', id!).order('created_at', { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!id && can('proposals', 'read'),
  });

  if (permLoading || isLoading) {
    return <div className="flex h-96 items-center justify-center"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>;
  }
  if (!can('leads', 'read')) {
    return <div className="p-4 sm:p-6 lg:p-8"><NoAccessState moduleLabel="leads" /></div>;
  }
  const back = (
    <Button variant="ghost" size="sm" asChild className="-ml-3">
      <Link to="/leads"><ArrowLeft className="mr-1.5 h-4 w-4" />All leads</Link>
    </Button>
  );
  if (!lead) {
    return <div className="space-y-4 p-4 sm:p-6 lg:p-8">{back}<p className="text-muted-foreground">This lead doesn't exist, or it was deleted.</p></div>;
  }

  const canUpdate = can('leads', 'update');
  const whatsApp = whatsAppUrl(lead.phone);

  const openFile = async () => {
    const { data, error } = await supabase.storage.from('project-attachments').createSignedUrl(lead.file_url!, 60, { download: lead.file_name || true });
    if (error) return toast.error("Couldn't open the file");
    window.location.assign(data.signedUrl);
  };
  const writeProposal = () =>
    convert.mutate({ id: lead.id, win: false }, { onSuccess: () => navigate(`/proposals?lead=${lead.id}`) });

  const facts: [string, React.ReactNode][] = [
    ['Contact', lead.contact_name],
    ['Company', lead.company_name],
    ['Email', lead.email && <a href={`mailto:${lead.email}`} className="break-all text-primary hover:underline">{lead.email}</a>],
    ['Phone', lead.phone && <a href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`} className="text-primary hover:underline">{lead.phone}</a>],
    ['Likely value', canViewFinancials && lead.value ? formatRupees(lead.value) : null],
    ['Type of work', PROJECT_TYPES[lead.project_type] ?? lead.project_type],
    ['Came from', LEAD_SOURCES[lead.source] ?? lead.source],
  ];

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        {back}
        <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h1 className="break-words text-2xl font-bold tracking-tight sm:text-3xl">{lead.title}</h1>
            <p className="mt-1 text-muted-foreground">{[lead.contact_name, lead.company_name].filter(Boolean).join(', ')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isOpen(lead) && canUpdate ? (
              <>
                <Select value={lead.stage} onValueChange={(stage) => update.mutate({ id: lead.id, changes: { stage } })}>
                  <SelectTrigger className="w-40" aria-label="Stage"><SelectValue /></SelectTrigger>
                  <SelectContent>{OPEN_STAGES.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="outline" onClick={() => setLostLead(lead)}>Lost</Button>
                <Button onClick={() => setWonLead(lead)}>Won</Button>
              </>
            ) : (
              <>
                <span className="text-sm font-medium">{STAGE_LABELS[lead.stage]}{lead.lost_reason ? `: ${lead.lost_reason}` : ''}</span>
                {lead.stage === 'lost' && canUpdate && <Button variant="outline" onClick={() => update.mutate({ id: lead.id, changes: { stage: 'contacted' } })}>Reopen</Button>}
                {lead.project_id && can('projects', 'read') && <Button asChild><Link to={`/projects/${lead.project_id}`}>Open project</Link></Button>}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {isOpen(lead) && <NextStepCard lead={lead} canUpdate={canUpdate} />}
          {(lead.details || lead.file_url) && (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-lg">What they told you</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {lead.details && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{lead.details}</p>}
                {lead.file_url && <Button variant="outline" size="sm" onClick={openFile}><Paperclip className="mr-1.5 h-4 w-4" />{lead.file_name || 'Attachment'}</Button>}
              </CardContent>
            </Card>
          )}
          <LeadActivity lead={lead} />
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-lg">Details</CardTitle>
              {canUpdate && <Button variant="ghost" size="sm" onClick={() => setIsEditing(true)}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button>}
            </CardHeader>
            <CardContent className="space-y-4">
              <dl className="space-y-3 text-sm">
                {facts.filter(([, value]) => value).map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-4">
                    <dt className="shrink-0 text-muted-foreground">{label}</dt>
                    <dd className="min-w-0 text-right font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              {whatsApp && (
                <Button variant="outline" className="w-full" asChild>
                  <a href={whatsApp} target="_blank" rel="noopener noreferrer"><MessageCircle className="mr-2 h-4 w-4" />Message on WhatsApp</a>
                </Button>
              )}
              {lead.client_id && can('clients', 'read') && (
                <Button variant="outline" className="w-full" asChild><Link to={`/clients/${lead.client_id}`}>Open client record</Link></Button>
              )}
            </CardContent>
          </Card>

          {can('proposals', 'read') && (
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-lg">Proposals</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {proposals.map((p) => (
                  <Link key={p.id} to={`/proposals/${p.id}`} className="flex items-center justify-between gap-3 text-sm font-medium hover:text-primary">
                    <span className="min-w-0 truncate">{p.title}</span><StatusBadge status={p.status as StatusType} />
                  </Link>
                ))}
                {proposals.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
                {isOpen(lead) && canUpdate && can('proposals', 'create') && (
                  <Button variant="outline" className="w-full" onClick={writeProposal} disabled={convert.isPending}>
                    {convert.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileText className="mr-2 h-4 w-4" />}Write proposal
                  </Button>
                )}
              </CardContent>
            </Card>
          )}

          {can('leads', 'delete') && (
            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setIsDeleting(true)}><Trash2 className="mr-1.5 h-4 w-4" />Delete lead</Button>
          )}
        </div>
      </div>

      <LeadFormDialog open={isEditing} onOpenChange={setIsEditing} lead={lead} />
      <WonLeadDialog lead={wonLead} onClose={() => setWonLead(null)} />
      <LostLeadDialog lead={lostLead} onClose={() => setLostLead(null)} />
      <AlertDialog open={isDeleting} onOpenChange={setIsDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this lead?</AlertDialogTitle>
            <AlertDialogDescription>This removes the lead and its activity for good. Any client, project or proposal made from it stays. If it didn't work out, mark it as lost instead.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove.mutate(lead.id, { onSuccess: () => navigate('/leads', { replace: true }) })}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
