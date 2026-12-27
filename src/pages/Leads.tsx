import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Plus, Search, Target } from 'lucide-react';
import { EmptyState } from '@/components/shared/EmptyState';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { PageHeader } from '@/components/shared/PageHeader';
import { RequirePermission } from '@/components/shared/RequirePermission';
import { WonLeadDialog, LostLeadDialog } from '@/components/leads/CloseLeadDialogs';
import { LeadCard, LeadMenu, NextStep, type LeadActions } from '@/components/leads/LeadCard';
import { LeadFormDialog } from '@/components/leads/LeadFormDialog';
import { WaitingProposals } from '@/components/leads/WaitingProposals';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ViewToggle } from '@/components/ui/view-toggle';
import { useLeadMutations, useLeads } from '@/hooks/useLeads';
import { useViewMode } from '@/hooks/useViewMode';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { OPEN_STAGES, STAGE_LABELS, chanceOf, formatRupees, isOpen, needsAttention, type Lead, type LeadStage } from '@/lib/leads';
import { cn } from '@/lib/utils';

const sum = (leads: Lead[], weight: (lead: Lead) => number = () => 1) =>
  Math.round(leads.reduce((total, lead) => total + (lead.value ?? 0) * weight(lead), 0));

// The date that matters most first; leads with nothing planned come before all.
const byNextStep = (a: Lead, b: Lead) =>
  (a.next_step ? a.next_step_date ?? '9999' : '').localeCompare(b.next_step ? b.next_step_date ?? '9999' : '');

type Filter = 'open' | 'attention' | 'won' | 'lost';

export default function Leads() {
  const { can, canViewFinancials, loading: permLoading } = useWorkspaceUser();
  const { data: leads = [], isLoading, error } = useLeads();
  const { update } = useLeadMutations();
  const [viewMode, setViewMode] = useViewMode('leads', 'grid');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [mobileStage, setMobileStage] = useState<LeadStage>('new');
  const [dropStage, setDropStage] = useState<LeadStage | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [wonLead, setWonLead] = useState<Lead | null>(null);
  const [lostLead, setLostLead] = useState<Lead | null>(null);

  const open = useMemo(() => leads.filter(isOpen), [leads]);
  const attention = useMemo(() => open.filter(needsAttention), [open]);

  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    const inFilter = { open, attention, won: leads.filter((l) => l.stage === 'won'), lost: leads.filter((l) => l.stage === 'lost') }[filter];
    return inFilter
      .filter((l) => !query || [l.title, l.contact_name, l.company_name, l.email].some((text) => text?.toLowerCase().includes(query)))
      .sort(byNextStep);
  }, [leads, open, attention, filter, search]);

  if (permLoading || isLoading) {
    return (
      <div className="flex h-96 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!can('leads', 'read')) {
    return (
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <PageHeader title="Leads" description="From first enquiry to signed client" />
        <NoAccessState moduleLabel="leads" />
      </div>
    );
  }

  const actions: LeadActions = {
    canUpdate: can('leads', 'update'),
    onMove: (lead, stage) => update.mutate({ id: lead.id, changes: { stage } }),
    onWon: setWonLead,
    onLost: setLostLead,
  };

  const handleDrop = (stage: LeadStage) => (e: React.DragEvent) => {
    e.preventDefault();
    setDropStage(null);
    const lead = leads.find((l) => l.id === e.dataTransfer.getData('text/plain'));
    if (lead && isOpen(lead) && lead.stage !== stage) actions.onMove(lead, stage);
  };

  const filters: { id: Filter; label: string; count: number }[] = [
    { id: 'open', label: 'Open', count: open.length },
    { id: 'attention', label: 'Needs you', count: attention.length },
    { id: 'won', label: 'Won', count: leads.filter((l) => l.stage === 'won').length },
    { id: 'lost', label: 'Lost', count: leads.filter((l) => l.stage === 'lost').length },
  ];
  // Won and lost leads have no stage left to show on a board.
  const isBoard = viewMode === 'grid' && (filter === 'open' || filter === 'attention');

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title="Leads"
        description="From first enquiry to signed client"
        actions={
          <RequirePermission module="leads" action="create">
            <Button size="lg" onClick={() => setIsAdding(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Add Lead
            </Button>
          </RequirePermission>
        }
      />

      {error ? (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Couldn't load your leads: {error.message}
        </p>
      ) : leads.length === 0 ? (
        <EmptyState
          icon={Target}
          title="No leads yet"
          description="Add people who might become clients. Enquiries from your portfolio page also arrive here."
          actionLabel={can('leads', 'create') ? 'Add Lead' : undefined}
          onAction={() => setIsAdding(true)}
        />
      ) : (
        <>
          {canViewFinancials && open.length > 0 && (
            <p className="text-sm text-muted-foreground">
              <strong className="font-semibold text-foreground">{formatRupees(sum(open))}</strong> in open leads,{' '}
              <strong className="font-semibold text-foreground">{formatRupees(sum(open, (l) => chanceOf(l.stage)))}</strong> likely
              going by the stage each one is at.
            </p>
          )}

          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Search leads..." aria-label="Search leads" value={search} onChange={(e) => setSearch(e.target.value)} className="h-11 pl-11" />
            </div>
            <div className="flex items-center gap-2">
              <div className="flex flex-1 gap-1 overflow-x-auto" role="group" aria-label="Show">
                {filters.map((f) => (
                  <Button key={f.id} size="sm" variant={filter === f.id ? 'secondary' : 'ghost'} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)} className="shrink-0">
                    {f.label}
                    <span className={cn('ml-1.5 tabular-nums', f.id === 'attention' && f.count > 0 ? 'text-destructive' : 'text-muted-foreground')}>{f.count}</span>
                  </Button>
                ))}
              </div>
              <ViewToggle mode={viewMode} onChange={setViewMode} />
            </div>
          </div>

          {isBoard ? (
            <>
              <div className="flex gap-2 overflow-x-auto pb-1 md:hidden" role="group" aria-label="Stage">
                {OPEN_STAGES.map((stage) => (
                  <Button key={stage.id} size="sm" variant={mobileStage === stage.id ? 'default' : 'outline'} aria-pressed={mobileStage === stage.id} onClick={() => setMobileStage(stage.id)} className="shrink-0 rounded-full">
                    {stage.label} {shown.filter((l) => l.stage === stage.id).length}
                  </Button>
                ))}
              </div>
              <div className="gap-3 md:flex md:overflow-x-auto md:pb-2">
                {OPEN_STAGES.map((stage) => {
                  const inStage = shown.filter((l) => l.stage === stage.id);
                  return (
                    <section
                      key={stage.id}
                      aria-label={stage.label}
                      onDragOver={(e) => { e.preventDefault(); setDropStage(stage.id); }}
                      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropStage(null); }}
                      onDrop={handleDrop(stage.id)}
                      className={cn(
                        'rounded-xl bg-muted/50 p-3 md:block md:min-h-64 md:min-w-[200px] md:flex-1',
                        mobileStage !== stage.id && 'hidden',
                        dropStage === stage.id && 'ring-2 ring-primary/50',
                      )}
                    >
                      <header className="mb-3 flex items-baseline justify-between gap-2 px-1">
                        <h2 className="text-sm font-semibold">{stage.label} <span className="font-normal text-muted-foreground">{inStage.length}</span></h2>
                        {canViewFinancials && inStage.length > 0 && <span className="text-xs tabular-nums text-muted-foreground">{formatRupees(sum(inStage))}</span>}
                      </header>
                      <div className="space-y-2">
                        {inStage.map((lead) => <LeadCard key={lead.id} lead={lead} {...actions} />)}
                        {inStage.length === 0 && <p className="px-1 py-6 text-center text-sm text-muted-foreground">No leads here</p>}
                      </div>
                    </section>
                  );
                })}
              </div>
            </>
          ) : shown.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">No leads to show.</p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
              {shown.map((lead) => (
                <li key={lead.id} className="flex items-center gap-3 bg-card px-4 py-3">
                  <Link to={`/leads/${lead.id}`} className="grid min-w-0 flex-1 gap-1 md:grid-cols-[1.4fr_130px_120px_1.6fr] md:items-center md:gap-4">
                    <span className="min-w-0">
                      <span className="block truncate font-medium hover:text-primary">{lead.title}</span>
                      <span className="block truncate text-sm text-muted-foreground">{lead.company_name || lead.contact_name}</span>
                    </span>
                    <span><Badge variant={lead.stage === 'won' ? 'success' : lead.stage === 'lost' ? 'secondary' : 'outline'}>{STAGE_LABELS[lead.stage]}</Badge></span>
                    <span className="text-sm font-medium tabular-nums">{lead.value ? formatRupees(lead.value) : ''}</span>
                    <span className="truncate text-sm"><NextStep lead={lead} /></span>
                  </Link>
                  <LeadMenu lead={lead} {...actions} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {can('proposals', 'read') && <WaitingProposals />}

      <LeadFormDialog open={isAdding} onOpenChange={setIsAdding} />
      <WonLeadDialog lead={wonLead} onClose={() => setWonLead(null)} />
      <LostLeadDialog lead={lostLead} onClose={() => setLostLead(null)} />
    </div>
  );
}
