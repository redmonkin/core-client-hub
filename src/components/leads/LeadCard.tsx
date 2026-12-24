import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { LEAD_SOURCES, OPEN_STAGES, dueLabel, formatRupees, isOpen, needsAttention, type Lead, type LeadStage } from '@/lib/leads';
import { cn } from '@/lib/utils';

export interface LeadActions {
  canUpdate: boolean;
  onMove: (lead: Lead, stage: LeadStage) => void;
  onWon: (lead: Lead) => void;
  onLost: (lead: Lead) => void;
}

export function LeadMenu({ lead, canUpdate, onMove, onWon, onLost }: LeadActions & { lead: Lead }) {
  if (!canUpdate || lead.stage === 'won') return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Move ${lead.title}`}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{isOpen(lead) ? 'Move to' : 'Reopen in'}</DropdownMenuLabel>
        {OPEN_STAGES.filter((stage) => stage.id !== lead.stage).map((stage) => (
          <DropdownMenuItem key={stage.id} onClick={() => onMove(lead, stage.id)}>{stage.label}</DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onWon(lead)}>Won…</DropdownMenuItem>
        {isOpen(lead) && <DropdownMenuItem onClick={() => onLost(lead)}>Lost…</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function NextStep({ lead }: { lead: Lead }) {
  if (!isOpen(lead)) return <span className="text-muted-foreground">{lead.stage === 'won' ? 'Now a client' : lead.lost_reason || 'Closed'}</span>;
  return (
    <span className={cn(needsAttention(lead) ? 'font-medium text-destructive' : 'text-muted-foreground')}>
      {lead.next_step ? `${lead.next_step} · ${dueLabel(lead.next_step_date)}` : 'No next step'}
    </span>
  );
}

export function LeadCard({ lead, ...actions }: LeadActions & { lead: Lead }) {
  const draggable = actions.canUpdate && isOpen(lead);
  return (
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', lead.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className={cn('rounded-lg border border-border bg-card p-3 shadow-sm transition-colors hover:border-primary/40', draggable && 'md:cursor-grab')}
    >
      <div className="flex items-start justify-between gap-1">
        <Link to={`/leads/${lead.id}`} draggable={false} className="min-w-0 flex-1">
          <p className="break-words font-medium leading-snug text-foreground hover:text-primary">{lead.title}</p>
          <p className="mt-0.5 truncate text-sm text-muted-foreground">{lead.company_name || lead.contact_name}</p>
        </Link>
        <LeadMenu lead={lead} {...actions} />
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-sm">
        <span className="font-semibold tabular-nums">{lead.value ? formatRupees(lead.value) : ''}</span>
        <span className="truncate text-xs text-muted-foreground">{LEAD_SOURCES[lead.source] ?? lead.source}</span>
      </div>
      <p className="mt-2 border-t border-border pt-2 text-xs"><NextStep lead={lead} /></p>
    </div>
  );
}
