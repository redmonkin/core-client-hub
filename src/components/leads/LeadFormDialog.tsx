import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useLeadMutations, type LeadFormValues } from '@/hooks/useLeads';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { LEAD_SOURCES, PROJECT_TYPES, isOpen, today, type Lead } from '@/lib/leads';

const emptyLead = (): LeadFormValues => ({
  title: '',
  contact_name: '',
  company_name: '',
  email: '',
  phone: '',
  source: 'referral',
  project_type: 'one-time',
  details: '',
  value: '',
  next_step: 'Reply to the enquiry',
  next_step_date: today(),
});

const fromLead = (lead: Lead): LeadFormValues => ({
  title: lead.title,
  contact_name: lead.contact_name,
  company_name: lead.company_name ?? '',
  email: lead.email ?? '',
  phone: lead.phone ?? '',
  source: lead.source,
  project_type: lead.project_type,
  details: lead.details ?? '',
  value: lead.value ? String(lead.value) : '',
  next_step: lead.next_step ?? '',
  next_step_date: lead.next_step_date ?? '',
});

interface LeadFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edits this lead; leave out to add a new one. */
  lead?: Lead;
}

export function LeadFormDialog({ open, onOpenChange, lead }: LeadFormDialogProps) {
  const { canViewFinancials } = useWorkspaceUser();
  const { save } = useLeadMutations();
  const [values, setValues] = useState<LeadFormValues>(emptyLead);

  useEffect(() => {
    if (open) setValues(lead ? fromLead(lead) : emptyLead());
    // Only when it opens: a background refetch must not wipe what's being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (key: keyof LeadFormValues) => (value: string) => setValues((prev) => ({ ...prev, [key]: value }));
  const field = (key: keyof LeadFormValues) => ({
    id: `lead-${key}`,
    value: values[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(key)(e.target.value),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save.mutate({ id: lead?.id, values }, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{lead ? 'Edit lead' : 'Add lead'}</DialogTitle>
          <DialogDescription>Someone who might become a client. You can fill in the rest later.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="lead-title">What they need *</Label>
              <Input {...field('title')} placeholder="e.g. Website redesign" maxLength={255} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-contact_name">Contact name *</Label>
              <Input {...field('contact_name')} maxLength={255} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-company_name">Company</Label>
              <Input {...field('company_name')} maxLength={255} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-email">Email</Label>
              <Input {...field('email')} type="email" maxLength={255} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-phone">Phone</Label>
              <Input {...field('phone')} type="tel" maxLength={50} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-source">Came from</Label>
              <Select value={values.source} onValueChange={set('source')}>
                <SelectTrigger id="lead-source"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(LEAD_SOURCES).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="lead-project_type">Type of work</Label>
              <Select value={values.project_type} onValueChange={set('project_type')}>
                <SelectTrigger id="lead-project_type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PROJECT_TYPES).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {canViewFinancials && (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="lead-value">Likely value (₹)</Label>
                <Input {...field('value')} type="number" min="0" step="any" inputMode="decimal" placeholder="A rough figure is fine" />
              </div>
            )}
            {(!lead || isOpen(lead)) && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="lead-next_step">Next step</Label>
                  <Input {...field('next_step')} maxLength={255} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lead-next_step_date">By</Label>
                  <Input {...field('next_step_date')} type="date" />
                </div>
              </>
            )}
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="lead-details">Details</Label>
              <Textarea {...field('details')} rows={4} placeholder="What they asked for, budget, timeline" />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {lead ? 'Save changes' : 'Add lead'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
