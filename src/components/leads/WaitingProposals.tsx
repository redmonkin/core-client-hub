import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { differenceInCalendarDays } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

const FOLLOW_UP_AFTER_DAYS = 2;

/** Proposals sent a few days ago that the client hasn't answered. */
export function WaitingProposals() {
  const { data: waiting = [] } = useQuery({
    queryKey: ['proposals', 'waiting'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('proposals')
        .select('id, title, updated_at, clients(client_name, company_name)')
        .eq('status', 'sent')
        .order('updated_at');
      if (error) throw error;
      return data
        .map((p) => ({ ...p, days: differenceInCalendarDays(new Date(), new Date(p.updated_at)) }))
        .filter((p) => p.days >= FOLLOW_UP_AFTER_DAYS);
    },
  });

  if (waiting.length === 0) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Proposals waiting for a reply</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {waiting.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
              <Link to={`/proposals/${p.id}`} className="min-w-0 font-medium hover:text-primary">{p.title}</Link>
              <span className="text-muted-foreground">
                {p.clients?.company_name || p.clients?.client_name} · {p.days} days since the last change
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          Got the answer by email or phone? Open the proposal and change its status.
        </p>
      </CardContent>
    </Card>
  );
}
