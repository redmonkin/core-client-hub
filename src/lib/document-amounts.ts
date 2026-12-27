// Cost breakdowns and contract values can't be read from their tables directly:
// the database only hands them to people with financial access, through
// get_document_amounts(). Select the columns below (never "*") and pass the
// rows through withAmounts().
import { supabase } from '@/integrations/supabase/client';

export const DOCUMENT_COLUMNS = {
  proposals:
    'id, user_id, client_id, project_id, lead_id, template_id, title, status, content, scope_of_work, customer_goals, duration, validity_date, created_at, updated_at',
  contracts:
    'id, user_id, client_id, project_id, template_id, contract_type, status, content, scope_of_work, start_date, end_date, renewal_frequency, client_signature, client_signature_captured_at, client_signature_image_url, is_external, file_url, file_name, file_type, created_at, updated_at',
  invoices:
    'id, user_id, client_id, project_id, contract_id, invoice_number, status, currency, issued_date, due_date, payment_terms, notes, paid_at, payment_provider, payment_reference, created_at, updated_at',
  recurring_invoices:
    'id, user_id, client_id, project_id, frequency, day_of_month, start_date, end_date, next_run_date, payment_terms, notes, auto_send, is_active, last_generated_invoice_id, created_at, updated_at',
} as const;

export type AmountKind = keyof typeof DOCUMENT_COLUMNS;

type Amounts<K extends AmountKind> = K extends 'contracts'
  ? { cost_breakdown: string | null; value: number }
  : { cost_breakdown: string | null };

/** Adds the amounts to rows. Without financial access they come back empty (null / 0). */
export async function withAmounts<K extends AmountKind, T extends { id: string }>(
  kind: K,
  rows: T[],
): Promise<(T & Amounts<K>)[]> {
  if (rows.length === 0) return [];
  const { data, error } = await supabase.rpc('get_document_amounts', {
    _kind: kind as string,
    _ids: rows.map((row) => row.id),
  });
  if (error) throw error;
  const byId = new Map((data ?? []).map((row) => [row.id, row]));
  return rows.map((row) => {
    const amounts = byId.get(row.id);
    const cost_breakdown = amounts?.cost_breakdown ?? null;
    return (kind === 'contracts'
      ? { ...row, cost_breakdown, value: Number(amounts?.value ?? 0) }
      : { ...row, cost_breakdown }) as T & Amounts<K>;
  });
}

/**
 * The amounts for a document that's about to be emailed. Anyone allowed to send
 * it gets them, with or without financial access: the client's PDF must be complete.
 */
export async function amountsForSending(kind: 'proposals' | 'contracts' | 'invoices', id: string) {
  const { data, error } = await supabase.rpc('get_sending_amounts', { _kind: kind as string, _id: id });
  if (error) throw error;
  const row = data?.[0];
  if (!row) throw new Error("You don't have permission to send this document");
  return row;
}
