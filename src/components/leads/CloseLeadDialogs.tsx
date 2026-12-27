import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLeadMutations } from '@/hooks/useLeads';
import type { Lead } from '@/lib/leads';

interface CloseLeadDialogProps {
  lead: Lead | null;
  onClose: () => void;
}

/** Marks a lead as won: creates the client and the project. */
export function WonLeadDialog({ lead, onClose }: CloseLeadDialogProps) {
  const navigate = useNavigate();
  const { convert } = useLeadMutations();
  const [projectName, setProjectName] = useState('');

  useEffect(() => {
    if (lead) setProjectName(lead.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead) return;
    convert.mutate(
      { id: lead.id, win: true, projectName },
      {
        onSuccess: (result) => {
          onClose();
          toast.success('Lead won. The client and project are ready.');
          if (result?.project_id) navigate(`/projects/${result.project_id}`);
        },
      },
    );
  };

  return (
    <Dialog open={!!lead} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark as won</DialogTitle>
          <DialogDescription>
            {lead?.client_id
              ? 'This creates a project for the client and carries over the details of the enquiry.'
              : `This adds ${lead?.company_name || lead?.contact_name || 'them'} to your clients and creates a project with the details of the enquiry. If a client with the same email exists, it's used instead.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="won-project">Project name</Label>
            <Input id="won-project" value={projectName} onChange={(e) => setProjectName(e.target.value)} maxLength={255} required />
            <p className="text-xs text-muted-foreground">If a proposal for this lead already has a project, that project is used.</p>
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={convert.isPending}>
              {convert.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Create client and project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LostLeadDialog({ lead, onClose }: CloseLeadDialogProps) {
  const { update } = useLeadMutations();
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (lead) setReason('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead?.id]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!lead) return;
    update.mutate({ id: lead.id, changes: { stage: 'lost', lost_reason: reason.trim() || null } }, { onSuccess: onClose });
  };

  return (
    <Dialog open={!!lead} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark as lost</DialogTitle>
          <DialogDescription>The lead stays on record and can be reopened.</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="lost-reason">Why? (optional)</Label>
            <Input id="lost-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Budget too low" maxLength={255} />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={update.isPending}>Mark as lost</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
