import { useState, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import {
  Plus, Search, MoreHorizontal, Loader2, Pencil, Trash2, Send, LinkIcon,
  CheckCircle2, Download, FileText, Wallet, Ban, Eye, Copy, RefreshCw, Users, BellRing,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useWorkspaceUser } from '@/hooks/useWorkspaceUser';
import { PageHeader } from '@/components/shared/PageHeader';
import { RequirePermission } from '@/components/shared/RequirePermission';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { EmptyState } from '@/components/shared/EmptyState';
import { NoAccessState } from '@/components/shared/NoAccessState';
import { SortableTableHead, toggleSort, compareValues, type SortState } from '@/components/shared/SortableTableHead';
import { TablePagination } from '@/components/shared/TablePagination';
import { usePagination, DEFAULT_PAGE_SIZE } from '@/hooks/usePagination';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent } from '@/components/ui/card';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InvoiceLineItems } from '@/components/invoices/InvoiceLineItems';
import { RecurringInvoices } from '@/components/invoices/RecurringInvoices';
import { RecurringExpenses } from '@/components/invoices/RecurringExpenses';
import { InvoiceItemsCatalog } from '@/components/invoices/InvoiceItemsCatalog';
import { Expenses } from '@/components/invoices/Expenses';
import { AccountsOverview } from '@/components/invoices/AccountsOverview';
import { TransactionsLedger } from '@/components/invoices/TransactionsLedger';
import { TaxDeductions } from '@/components/invoices/TaxDeductions';
import { buildInvoiceLineItemsHtml, getInvoiceTotalFromJson, formatInvoiceCurrency, numberToIndianWords, createEmptyInvoiceLineItem, escapeInvoiceHtml, buildDefaultInvoiceLineItems, parseInvoiceLineItems } from '@/lib/invoice-utils';
import { summarizeAmc } from '@/lib/amc';
import { exportToPdf, getPdfBase64 } from '@/lib/pdf-export';
import { getOrCreateInvoicePortalAccess, regenerateInvoicePortalAccess, type PortalAccessResult } from '@/lib/invoice-portal-access';
import { toast } from 'sonner';
import { DOCUMENT_COLUMNS, amountsForSending, withAmounts } from '@/lib/document-amounts';
import { HiddenAmountsNote } from '@/components/shared/HiddenAmountsNote';

const formatCurrency = formatInvoiceCurrency;

const PAYMENT_TERMS = [
  { value: 'net15', label: 'Net 15', days: 15 },
  { value: 'net30', label: 'Net 30', days: 30 },
  { value: 'net45', label: 'Net 45', days: 45 },
  { value: 'net60', label: 'Net 60', days: 60 },
  { value: 'custom', label: 'Custom', days: null },
] as const;
const PAYMENT_TERMS_LABELS: Record<string, string> = Object.fromEntries(PAYMENT_TERMS.map((t) => [t.value, t.label]));

const PAYMENT_MODES = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'bank_remittance', label: 'Bank Remittance' },
  { value: 'card', label: 'Card' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'other', label: 'Other' },
] as const;

interface Invoice {
  id: string;
  user_id: string;
  client_id: string;
  project_id: string | null;
  contract_id: string | null;
  invoice_number: string;
  status: string;
  currency: string;
  cost_breakdown: string | null;
  due_date: string | null;
  issued_date: string;
  payment_terms: string | null;
  paid_at: string | null;
  notes: string | null;
}

type InvoiceAmount = { invoice_id: string; total_amount: number; amount_paid: number };
type InvoicePayment = { invoice_id: string; amount: number; tax_deducted_amount: number; payment_date: string };
type PaymentSummary = { paid: number; taxDeducted: number; lastPaymentDate: string; count: number };

function summarizePayments(payments: InvoicePayment[]): Map<string, PaymentSummary> {
  const byInvoice = new Map<string, PaymentSummary>();
  for (const p of payments) {
    const existing = byInvoice.get(p.invoice_id) || { paid: 0, taxDeducted: 0, lastPaymentDate: p.payment_date, count: 0 };
    existing.paid += p.amount;
    existing.taxDeducted += p.tax_deducted_amount || 0;
    existing.count += 1;
    if (p.payment_date > existing.lastPaymentDate) existing.lastPaymentDate = p.payment_date;
    byInvoice.set(p.invoice_id, existing);
  }
  return byInvoice;
}

type InvoiceSortKey ='invoice_number' | 'client' | 'status' | 'due_date' | 'issued_date' | 'amount';

interface InvoiceFormState {
  invoice_number: string;
  client_id: string;
  project_id: string;
  contract_id: string;
  issued_date: string;
  payment_terms: string;
  due_date: string;
  notes: string;
  cost_breakdown: string;
}

const todayIso = () => new Date().toISOString().split('T')[0];

const emptyForm: InvoiceFormState = {
  invoice_number: '',
  client_id: '',
  project_id: '',
  contract_id: '',
  issued_date: todayIso(),
  payment_terms: 'net15',
  due_date: '',
  notes: '',
  cost_breakdown: '',
};

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr);
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

const isInvoiceOverdue = (invoice: Pick<Invoice, 'status' | 'due_date'>) =>
  (invoice.status === 'sent' || invoice.status === 'partial') && !!invoice.due_date && new Date(invoice.due_date) < new Date();

export default function Invoices() {
  const { user } = useAuth();
  const { workspaceUserId, canViewFinancials, can, loading: permLoading } = useWorkspaceUser();
  const queryClient = useQueryClient();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [invoiceSort, setInvoiceSort] = useState<SortState<InvoiceSortKey>>({ key: 'issued_date', direction: 'desc' });
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<InvoiceFormState>({ ...emptyForm });
  // Extra AMC work on the invoice being created. Each line item carries its task's id.
  const [extraWorkIds, setExtraWorkIds] = useState<string[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [voidingId, setVoidingId] = useState<string | null>(null);
  const [sendingInvoice, setSendingInvoice] = useState<Invoice | null>(null);
  // 'reminder' asks for payment on an invoice the client already has.
  const [sendMode, setSendMode] = useState<'send' | 'reminder'>('send');
  const [isSending, setIsSending] = useState(false);
  const [emailSubject, setEmailSubject] = useState('');
  const [emailIntro, setEmailIntro] = useState('');
  const [selectedCcEmails, setSelectedCcEmails] = useState<string[]>([]);
  const [payingInvoice, setPayingInvoice] = useState<Invoice | null>(null);
  const [paymentAmountInput, setPaymentAmountInput] = useState('');
  const [bankChargesInput, setBankChargesInput] = useState('0');
  const [paymentDateInput, setPaymentDateInput] = useState(todayIso());
  const [paymentModeInput, setPaymentModeInput] = useState('cash');
  const [taxDeductedInput, setTaxDeductedInput] = useState(false);
  const [taxAmountInput, setTaxAmountInput] = useState('0');
  const [referenceNumberInput, setReferenceNumberInput] = useState('');
  const [paymentNotesInput, setPaymentNotesInput] = useState('');
  const [sendThankYou, setSendThankYou] = useState(true);
  const [thankYouMessage, setThankYouMessage] = useState('');
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [linkInvoice, setLinkInvoice] = useState<Invoice | null>(null);
  const [portalAccess, setPortalAccess] = useState<PortalAccessResult | null>(null);
  const [isLoadingLink, setIsLoadingLink] = useState(false);

  const { data: invoices = [], isLoading } = useQuery({
    queryKey: ['invoices', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('invoices').select(DOCUMENT_COLUMNS.invoices).order('created_at', { ascending: false });
      if (error) throw error;
      return (await withAmounts('invoices', data)) as Invoice[];
    },
    enabled: !!workspaceUserId,
  });

  // RLS naturally omits rows the caller doesn't have can_view_financials access
  // to — missing entries here mean "not permitted to see this amount", not "zero".
  const { data: amounts = [] } = useQuery({
    queryKey: ['invoice-amounts', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('invoice_amounts').select('*');
      if (error) throw error;
      return data as InvoiceAmount[];
    },
    enabled: !!workspaceUserId,
  });
  const amountsByInvoice = new Map(amounts.map((a) => [a.invoice_id, a]));

  // Same RLS-driven "financial access" gate as invoice_amounts -- used to
  // build the paid/tax-deducted/balance summary block on the invoice PDF.
  const { data: payments = [] } = useQuery({
    queryKey: ['invoice-payments-summary', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('invoice_payments').select('invoice_id, amount, tax_deducted_amount, payment_date');
      if (error) throw error;
      return data as InvoicePayment[];
    },
    enabled: !!workspaceUserId,
  });
  const paymentSummaryByInvoice = summarizePayments(payments);

  const { data: clients = [] } = useQuery({
    queryKey: ['clients-list', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('clients').select('id, client_name, company_name, billing_address, email').order('client_name');
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceUserId,
  });

  const { data: projects = [] } = useQuery({
    queryKey: ['projects-list', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('projects').select('id, project_name, client_id').order('project_name');
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceUserId,
  });

  const { data: contracts = [] } = useQuery({
    queryKey: ['contracts-list', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('contracts').select('id, contract_type, client_id, project_id, start_date, end_date').order('created_at', { ascending: false });
      if (error) throw error;
      return withAmounts('contracts', data);
    },
    enabled: !!workspaceUserId,
  });

  const { data: selectedClientContacts = [] } = useQuery({
    queryKey: ['client-contacts', sendingInvoice?.client_id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('client_contacts')
        .select('*')
        .eq('client_id', sendingInvoice!.client_id)
        .order('is_primary', { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!sendingInvoice?.client_id,
  });

  const { data: branding } = useQuery({
    queryKey: ['branding-settings', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('branding_settings').select('*').eq('user_id', workspaceUserId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceUserId,
  });

  const { data: invoiceSettings } = useQuery({
    queryKey: ['invoice-settings', workspaceUserId],
    queryFn: async () => {
      const { data, error } = await supabase.from('invoice_settings').select('*').eq('user_id', workspaceUserId!).maybeSingle();
      if (error) throw error;
      return data;
    },
    enabled: !!workspaceUserId,
  });

  const getProjectName = (projectId: string | null) => projects.find((p) => p.id === projectId)?.project_name;
  const getClient = (clientId: string) => clients.find((c) => c.id === clientId);
  const getClientName = (clientId: string) => {
    const c = getClient(clientId);
    return c?.client_name || c?.company_name || 'Unknown Client';
  };

  // Purely a client-side suggestion of what create_invoice will generate if
  // the invoice number field is left untouched -- it doesn't reserve or
  // increment anything, so it can drift from the real next number if another
  // invoice is created concurrently, but the user can always edit the field.
  const nextInvoiceNumberPreview = () => {
    const prefix = invoiceSettings?.invoice_prefix ?? 'INV-';
    const next = invoiceSettings?.next_invoice_number ?? 1;
    const padding = invoiceSettings?.number_padding ?? 4;
    return `${prefix}${String(next).padStart(padding, '0')}`;
  };

  const openCreateDialog = () => {
    setEditingId(null);
    setExtraWorkIds([]);
    setForm({ ...emptyForm, invoice_number: nextInvoiceNumberPreview(), issued_date: todayIso(), due_date: addDays(todayIso(), 15) });
    setIsDialogOpen(true);
  };

  const openEditDialog = (invoice: Invoice) => {
    setEditingId(invoice.id);
    setExtraWorkIds([]);
    setForm({
      invoice_number: invoice.invoice_number,
      client_id: invoice.client_id,
      project_id: invoice.project_id || '',
      contract_id: invoice.contract_id || '',
      issued_date: invoice.issued_date || todayIso(),
      payment_terms: invoice.payment_terms || 'custom',
      due_date: invoice.due_date || '',
      notes: invoice.notes || '',
      cost_breakdown: invoice.cost_breakdown || '',
    });
    setIsDialogOpen(true);
  };

  const applyPaymentTerms = (term: string, issuedDate = form.issued_date) => {
    const termDef = PAYMENT_TERMS.find((t) => t.value === term);
    setForm((prev) => ({
      ...prev,
      payment_terms: term,
      due_date: termDef?.days != null ? addDays(issuedDate || todayIso(), termDef.days) : prev.due_date,
    }));
  };

  const contractLabel = (c: { contract_type: string; project_id: string | null; start_date: string; end_date: string }) => {
    const projectName = getProjectName(c.project_id);
    const typeLabel = c.contract_type === 'amc' ? 'AMC' : c.contract_type === 'retainer' ? 'Retainer' : c.contract_type === 'fixed' ? 'Fixed' : c.contract_type;
    const dateRange = `${format(new Date(c.start_date), 'MMM yyyy')}–${format(new Date(c.end_date), 'MMM yyyy')}`;
    return `${typeLabel} — ${projectName || 'No project'} (${dateRange})`;
  };

  const applyContractPrefill = (contractId: string) => {
    const contract = contracts.find((c) => c.id === contractId);
    if (!contract) {
      setForm((prev) => ({ ...prev, contract_id: '' }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      contract_id: contractId,
      client_id: contract.client_id,
      project_id: contract.project_id || prev.project_id,
      cost_breakdown: JSON.stringify({
        items: [{ ...createEmptyInvoiceLineItem(), name: `${contract.contract_type} contract`, quantity: 1, unit: 'fixed', unitPrice: contract.value || 0 }],
        additionalDiscount: 0,
        additionalDiscountType: 'percent',
        taxRate: 0,
        notes: '',
      }),
    }));
  };

  // One line per piece of extra work on an AMC, at the AMC's rate.
  const openExtraHoursInvoice = async (contractId: string) => {
    const contract = contracts.find((c) => c.id === contractId);
    if (!contract?.project_id) {
      toast.error("Couldn't find the extra work for that AMC");
      return;
    }
    const [work, rate] = await Promise.all([
      supabase
        .from('timesheets')
        .select('id, project_id, task, owner, date, duration, status, billing, invoice_id')
        .eq('project_id', contract.project_id)
        .eq('billing', 'extra')
        .eq('status', 'completed')
        .is('invoice_id', null)
        .order('date'),
      supabase.from('amc_rates').select('extra_hour_rate').eq('contract_id', contractId).maybeSingle(),
    ]);
    const error = work.error ?? rate.error;
    if (error) {
      toast.error("Couldn't load the extra work: " + error.message);
      return;
    }
    if (!rate.data) {
      toast.error('Set a rate for extra hours on the AMC first');
      return;
    }
    const { toInvoice } = summarizeAmc({ ...contract, status: '' }, work.data ?? [], null);
    if (toInvoice.length === 0) {
      toast.info('There is no extra work to invoice');
      return;
    }
    const hourlyRate = Number(rate.data.extra_hour_rate);
    setExtraWorkIds(toInvoice.map((w) => w.id));
    setForm((prev) => ({
      ...prev,
      cost_breakdown: JSON.stringify({
        ...buildDefaultInvoiceLineItems(),
        items: toInvoice.map((w) => ({
          ...createEmptyInvoiceLineItem(),
          id: w.id,
          name: w.task,
          description: `Extra work, ${format(parseISO(w.date), 'd MMM yyyy')}`,
          quantity: Number(w.duration),
          unitPrice: hourlyRate,
        })),
      }),
    }));
    setIsDialogOpen(true);
  };

  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const contractId = searchParams.get('contractId');
    // Wait for the settings too, or the suggested invoice number is wrong.
    if (contractId && contracts.length > 0 && invoiceSettings !== undefined) {
      const forExtraHours = searchParams.get('extraHours') === '1';
      setSearchParams({}, { replace: true });
      setEditingId(null);
      setExtraWorkIds([]);
      setForm({ ...emptyForm, invoice_number: nextInvoiceNumberPreview(), issued_date: todayIso(), due_date: addDays(todayIso(), 15) });
      applyContractPrefill(contractId);
      if (forExtraHours) openExtraHoursInvoice(contractId);
      else setIsDialogOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contracts, invoiceSettings]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form.client_id) throw new Error('Client is required');
      if (!form.invoice_number.trim()) throw new Error('Invoice number is required');
      const numericTotal = getInvoiceTotalFromJson(form.cost_breakdown || '{}');

      if (editingId) {
        const { error } = await supabase.from('invoices').update({
          invoice_number: form.invoice_number.trim(),
          client_id: form.client_id,
          project_id: form.project_id || null,
          contract_id: form.contract_id || null,
          issued_date: form.issued_date || todayIso(),
          payment_terms: form.payment_terms || null,
          due_date: form.due_date || null,
          notes: form.notes || null,
          cost_breakdown: form.cost_breakdown || null,
        }).eq('id', editingId);
        if (error) throw error;

        if (canViewFinancials) {
          const { error: amountError } = await supabase.from('invoice_amounts').upsert({
            invoice_id: editingId,
            total_amount: numericTotal,
          });
          if (amountError) throw amountError;
        }
        return editingId;
      }

      // Number allocation, the invoices insert, and the invoice_amounts insert
      // all happen atomically in one server-side function so a failure partway
      // through can't burn/skip an invoice number (see create_invoice migration).
      const invoiceArgs = {
        _client_id: form.client_id,
        _project_id: form.project_id || null,
        _contract_id: form.contract_id || null,
        _issued_date: form.issued_date || todayIso(),
        _payment_terms: form.payment_terms || null,
        _due_date: form.due_date || null,
        _notes: form.notes || null,
        _cost_breakdown: form.cost_breakdown || null,
        _total_amount: canViewFinancials ? numericTotal : null,
        _invoice_number: form.invoice_number.trim(),
      };
      // Work whose line was taken off the invoice stays unbilled.
      const lineIds = new Set(parseInvoiceLineItems(form.cost_breakdown).items.map((item) => item.id));
      const billedWork = extraWorkIds.filter((id) => lineIds.has(id));
      const { data: invoiceId, error } = billedWork.length > 0
        ? await supabase.rpc('create_extra_hours_invoice', { ...invoiceArgs, _task_ids: billedWork })
        : await supabase.rpc('create_invoice', invoiceArgs);
      if (error) {
        if (error.message?.includes('permission denied')) {
          throw new Error('You do not have permission to create invoices');
        }
        if (error.message?.includes('duplicate key') || error.message?.includes('already exists')) {
          throw new Error(`Invoice number "${form.invoice_number.trim()}" is already in use`);
        }
        throw error;
      }

      return invoiceId as string;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['invoice-amounts'] });
      if (extraWorkIds.length > 0) queryClient.invalidateQueries({ queryKey: ['timesheets'] });
      setExtraWorkIds([]);
      // create_invoice() advances invoice_settings.next_invoice_number
      // server-side -- refetch it so the next "New Invoice" dialog prefills
      // with the updated number instead of the one just used.
      if (!editingId) queryClient.invalidateQueries({ queryKey: ['invoice-settings'] });
      setIsDialogOpen(false);
      toast.success(editingId ? 'Invoice updated' : 'Invoice created');
    },
    onError: (error: Error) => {
      const message = error.message?.includes('duplicate key') || error.message?.includes('already exists')
        ? `Invoice number "${form.invoice_number.trim()}" is already in use`
        : error.message?.includes('frozen')
          ? 'This invoice is paid and its content is frozen'
          : error.message;
      toast.error(message);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('invoices').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      setDeletingId(null);
      queryClient.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Invoice deleted');
    },
    onError: (error: Error) => toast.error('Failed to delete: ' + error.message),
  });

  type RecordPaymentInput = {
    id: string;
    amount: number;
    bankCharges: number;
    paymentDate: string;
    paymentMode: string;
    taxDeducted: boolean;
    taxAmount: number;
    referenceNumber: string;
    notes: string;
    thankYouSent: boolean;
  };

  const recordPaymentMutation = useMutation({
    mutationFn: async (input: RecordPaymentInput) => {
      const { error } = await supabase.rpc('record_invoice_payment', {
        _invoice_id: input.id,
        _amount: input.amount,
        _bank_charges: input.bankCharges,
        _payment_date: input.paymentDate,
        _payment_mode: input.paymentMode || null,
        _tax_deducted: input.taxDeducted,
        _tax_amount: input.taxDeducted ? input.taxAmount : 0,
        _reference_number: input.referenceNumber || null,
        _notes: input.notes || null,
        _thank_you_sent: input.thankYouSent,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['invoice-amounts'] });
    },
  });

  const openPaymentDialog = (invoice: Invoice) => {
    const amount = amountsByInvoice.get(invoice.id);
    const balanceDue = amount ? amount.total_amount - amount.amount_paid : 0;
    if (balanceDue <= 0) {
      toast.error('No outstanding balance to record');
      return;
    }
    setPaymentAmountInput(balanceDue.toFixed(2));
    setBankChargesInput('0');
    setPaymentDateInput(todayIso());
    setPaymentModeInput('cash');
    setTaxDeductedInput(false);
    setTaxAmountInput('0');
    setReferenceNumberInput('');
    setPaymentNotesInput('');
    setSendThankYou(true);
    setThankYouMessage(`Thank you for your payment on invoice ${invoice.invoice_number}! We've received it and truly appreciate your business.`);
    setPayingInvoice(invoice);
  };

  const confirmRecordPayment = async () => {
    if (!payingInvoice) return;
    const amount = parseFloat(paymentAmountInput);
    if (!amount || amount <= 0) {
      toast.error('Enter a payment amount greater than zero');
      return;
    }
    const taxAmount = taxDeductedInput ? parseFloat(taxAmountInput) || 0 : 0;
    if (taxDeductedInput && taxAmount <= 0) {
      toast.error('Enter the tax amount that was deducted');
      return;
    }
    const settledAmount = amount + taxAmount;
    const existing = amountsByInvoice.get(payingInvoice.id);
    const balanceDue = existing ? existing.total_amount - existing.amount_paid : null;
    if (balanceDue != null && settledAmount > balanceDue) {
      toast.error(`Amount received + tax deducted (${formatCurrency(settledAmount)}) cannot exceed the balance due (${formatCurrency(balanceDue)})`);
      return;
    }
    const client = getClient(payingInvoice.client_id);
    const willSendThankYou = sendThankYou && !!client?.email;

    setIsRecordingPayment(true);
    try {
      await recordPaymentMutation.mutateAsync({
        id: payingInvoice.id,
        amount,
        bankCharges: parseFloat(bankChargesInput) || 0,
        paymentDate: paymentDateInput || todayIso(),
        paymentMode: paymentModeInput,
        taxDeducted: taxDeductedInput,
        taxAmount,
        referenceNumber: referenceNumberInput,
        notes: paymentNotesInput,
        thankYouSent: willSendThankYou,
      });

      if (willSendThankYou) {
        // The payment is saved by now, so a failure below is about the email only
        // and must not read as "record it again".
        try {
          // The invoice as it stands after this payment, stamped PAID (or
          // PARTIALLY PAID).
          const [{ data: freshAmount }, { data: freshPayments }] = await Promise.all([
            supabase.from('invoice_amounts').select('*').eq('invoice_id', payingInvoice.id).maybeSingle(),
            supabase.from('invoice_payments').select('invoice_id, amount, tax_deducted_amount, payment_date').eq('invoice_id', payingInvoice.id),
          ]);
          const base64 = await getPdfBase64(buildInvoicePdfHtml(payingInvoice, {
            amount: (freshAmount as InvoiceAmount | null) ?? undefined,
            paymentSummary: summarizePayments((freshPayments || []) as InvoicePayment[]).get(payingInvoice.id),
          }));
          const pdfAttachment = { filename: `${payingInvoice.invoice_number}.pdf`, content: base64 };

          const { error } = await supabase.functions.invoke('send-notification-email', {
            body: {
              type: 'invoice_paid',
              recipientEmail: '',
              recipientName: '',
              ccEmails: user?.email ? [user.email] : [],
              attachments: [pdfAttachment],
              data: {
                invoiceId: payingInvoice.id,
                invoiceNumber: payingInvoice.invoice_number,
                totalAmount: formatCurrency(settledAmount),
                thankYouMessage,
                senderName: user?.user_metadata?.full_name || null,
                senderCompany: branding?.company_name || null,
              },
            },
          });
          if (error) throw error;
          toast.success(`Payment recorded — thank-you email sent to ${client!.client_name}`);
        } catch (emailError: unknown) {
          console.error('Thank-you email failed:', emailError);
          toast.error('Payment recorded, but the thank-you email could not be sent: ' + (emailError instanceof Error ? emailError.message : String(emailError)));
        }
      } else {
        toast.success('Payment recorded');
      }
      setPayingInvoice(null);
    } catch (error: unknown) {
      toast.error('Failed to record payment: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const voidMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('invoices').update({ status: 'void' }).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      setVoidingId(null);
      queryClient.invalidateQueries({ queryKey: ['timesheets'] });
      toast.success('Invoice voided');
    },
    onError: (error: Error) => toast.error('Failed to void invoice: ' + error.message),
  });

  const handleSend = (invoice: Invoice, mode: 'send' | 'reminder' = 'send') => {
    const client = getClient(invoice.client_id);
    const clientName = client?.client_name || 'there';
    const number = invoice.invoice_number;
    setSendingInvoice(invoice);
    setSendMode(mode);
    setSelectedCcEmails([]);

    if (mode === 'send') {
      setEmailSubject(`Invoice ${number}`);
      setEmailIntro(`Hi ${clientName},\n\nThe following invoice has been raised for the services rendered. Please review the details below.`);
      return;
    }

    setEmailSubject(`Payment Reminder: Invoice ${number}`);
    let reminder: string;
    if (isInvoiceOverdue(invoice)) {
      reminder = `This is a friendly reminder that invoice ${number} is now overdue. Please arrange payment at your earliest convenience.`;
    } else if (invoice.due_date) {
      reminder = `This is a friendly reminder that invoice ${number} is due on ${format(new Date(invoice.due_date), 'd MMM yyyy')}. Please arrange payment by then.`;
    } else {
      reminder = `This is a friendly reminder that payment for invoice ${number} is still pending. Please arrange payment at your earliest convenience.`;
    }
    setEmailIntro(`Hi ${clientName},\n\n${reminder}`);
  };

  const confirmSend = async () => {
    if (!sendingInvoice) return;
    const client = getClient(sendingInvoice.client_id);
    if (!client) return;
    setIsSending(true);
    try {
      // Clients work from the attachment, so a PDF that can't be made stops the
      // email. Senders without financial access still send the full invoice.
      const sending = await amountsForSending('invoices', sendingInvoice.id);
      const amount: InvoiceAmount | undefined = sending.total_amount != null
        ? { invoice_id: sendingInvoice.id, total_amount: Number(sending.total_amount), amount_paid: Number(sending.amount_paid ?? 0) }
        : undefined;
      const balanceDue = amount ? amount.total_amount - amount.amount_paid : null;
      const base64 = await getPdfBase64(buildInvoicePdfHtml(
        { ...sendingInvoice, cost_breakdown: sending.cost_breakdown },
        {
          forSending: true,
          amount,
          paymentSummary: sending.payment_count > 0 && sending.last_payment_date
            ? {
                paid: amount?.amount_paid ?? 0,
                taxDeducted: Number(sending.tax_deducted ?? 0),
                lastPaymentDate: sending.last_payment_date,
                count: sending.payment_count,
              }
            : undefined,
        },
      ));
      const pdfAttachment = { filename: `${sendingInvoice.invoice_number}.pdf`, content: base64 };
      const portal = await getOrCreateInvoicePortalAccess(sendingInvoice.id, window.location.origin);

      const { error } = await supabase.functions.invoke('send-notification-email', {
        body: {
          // invoice_overdue renders the "Payment Reminder" email; its wording
          // comes from customIntro, so it also suits reminders before the due date.
          type: sendMode === 'reminder' ? 'invoice_overdue' : 'invoice_sent',
          recipientEmail: '',
          recipientName: '',
          ccEmails: [...(selectedCcEmails.length > 0 ? selectedCcEmails : []), ...(user?.email ? [user.email] : [])].filter((v, i, a) => a.indexOf(v) === i),
          attachments: [pdfAttachment],
          data: {
            invoiceId: sendingInvoice.id,
            invoiceNumber: sendingInvoice.invoice_number,
            projectName: getProjectName(sendingInvoice.project_id) || null,
            totalAmount: balanceDue != null ? formatCurrency(balanceDue) : (amount ? formatCurrency(amount.total_amount) : null),
            issuedDate: sendingInvoice.issued_date,
            dueDate: sendingInvoice.due_date,
            portalLink: portal.link,
            portalPassword: portal.password,
            senderName: user?.user_metadata?.full_name || null,
            senderCompany: branding?.company_name || null,
            customSubject: emailSubject?.trim() || null,
            customIntro: emailIntro?.trim() || null,
          },
        },
      });
      if (error) throw error;

      if (sendingInvoice.status === 'draft') {
        await supabase.from('invoices').update({ status: 'sent' }).eq('id', sendingInvoice.id);
      }

      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      const ccNote = selectedCcEmails.length > 0 ? ` (CC: ${selectedCcEmails.join(', ')})` : '';
      toast.success(`${sendMode === 'reminder' ? 'Payment reminder' : 'Invoice'} sent to ${client.client_name}${ccNote}`);
      setSendingInvoice(null);
    } catch (error: unknown) {
      toast.error('Failed to send invoice: ' + (error instanceof Error ? error.message : String(error)));
    } finally {
      setIsSending(false);
    }
  };

  const openLinkDialog = async (invoice: Invoice) => {
    setLinkInvoice(invoice);
    setPortalAccess(null);
    setIsLoadingLink(true);
    try {
      const portal = await getOrCreateInvoicePortalAccess(invoice.id, window.location.origin);
      setPortalAccess(portal);
    } catch {
      toast.error('Failed to generate share link');
      setLinkInvoice(null);
    } finally {
      setIsLoadingLink(false);
    }
  };

  const regenerateLink = async () => {
    if (!linkInvoice) return;
    setIsLoadingLink(true);
    try {
      const portal = await regenerateInvoicePortalAccess(linkInvoice.id, window.location.origin);
      setPortalAccess(portal);
      toast.success('New link and password generated — the old link no longer works');
    } catch {
      toast.error('Failed to regenerate share link');
    } finally {
      setIsLoadingLink(false);
    }
  };

  const copyToClipboard = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied to clipboard`);
    } catch {
      toast.error(`Failed to copy ${label.toLowerCase()}`);
    }
  };

  // `fresh` passes amounts read straight after recording a payment, before the
  // cached queries above have refetched.
  const buildInvoicePdfHtml = (invoice: Invoice, fresh?: { amount?: InvoiceAmount; paymentSummary?: PaymentSummary; forSending?: boolean }): string => {
    const client = getClient(invoice.client_id);
    const amount = fresh?.amount ?? amountsByInvoice.get(invoice.id);
    const { tableHtml } = canViewFinancials || fresh?.forSending
      ? buildInvoiceLineItemsHtml(invoice.cost_breakdown, invoice.currency)
      : { tableHtml: '<p><em>Line items are hidden: you don\'t have financial access.</em></p>' };
    const balanceDue = amount ? amount.total_amount - amount.amount_paid : null;
    const paymentSummary = fresh?.paymentSummary ?? paymentSummaryByInvoice.get(invoice.id);
    const fmt = (n: number) => formatCurrency(n, invoice.currency);
    const isPaid = !!amount && amount.amount_paid > 0 && (balanceDue ?? 0) <= 0.005;
    const stamp = amount && amount.amount_paid > 0
      ? (() => {
          const color = isPaid ? '#16a34a' : '#d97706';
          const date = paymentSummary ? format(new Date(paymentSummary.lastPaymentDate), 'dd MMM yyyy') : '';
          return `<div style="display:inline-block; margin-top:14px; transform:rotate(-8deg); border:3px solid ${color}; border-radius:8px; padding:4px 16px; color:${color}; text-align:center;">
            <div style="font-size:20px; font-weight:800; letter-spacing:3px; line-height:1.2;">${isPaid ? 'PAID' : 'PARTIALLY PAID'}</div>
            ${date ? `<div style="font-size:10px; font-weight:600; letter-spacing:1px;">${date}</div>` : ''}
          </div>`;
        })()
      : '';

    const bankRows = [
      invoiceSettings?.bank_account_name ? `<div>${escapeInvoiceHtml(invoiceSettings.bank_account_name)}</div>` : '',
      invoiceSettings?.account_number ? `<div>Account: #${escapeInvoiceHtml(invoiceSettings.account_number)}</div>` : '',
      invoiceSettings?.swift_code ? `<div>SWIFT: ${escapeInvoiceHtml(invoiceSettings.swift_code)}</div>` : '',
      invoiceSettings?.ifsc_code ? `<div>IFSC: ${escapeInvoiceHtml(invoiceSettings.ifsc_code)}</div>` : '',
      invoiceSettings?.pan ? `<div>PAN: ${escapeInvoiceHtml(invoiceSettings.pan)}</div>` : '',
      invoiceSettings?.upi_id ? `<div>UPI: ${escapeInvoiceHtml(invoiceSettings.upi_id)}</div>` : '',
    ].filter(Boolean).join('');

    const termsItems = (invoiceSettings?.terms_and_conditions || '')
      .split('\n').map((l) => l.trim()).filter(Boolean);

    const html = `
      <div style="font-family: Poppins, sans-serif; padding: 40px; max-width: 760px; color: #1f2937; font-size: 13px;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div>
            ${branding?.company_logo_url ? `<img src="${escapeInvoiceHtml(branding.company_logo_url)}" alt="Logo" style="max-height:56px; margin-bottom:8px;" />` : ''}
            <div style="font-weight:700; font-size:16px;">${escapeInvoiceHtml(branding?.company_name || '')}</div>
            ${branding?.company_address ? `<div style="color:#6b7280; white-space:pre-line; margin-top:4px;">${escapeInvoiceHtml(branding.company_address)}</div>` : ''}
            ${branding?.support_email ? `<div style="color:#6b7280; margin-top:4px;">${escapeInvoiceHtml(branding.support_email)}</div>` : ''}
          </div>
          <div style="text-align:right;">
            <div style="font-size:20px; font-weight:700;"># ${escapeInvoiceHtml(invoice.invoice_number)}</div>
            <div style="margin-top:12px; color:#6b7280; font-size:11px; text-transform:uppercase; letter-spacing:0.5px;">Balance Due</div>
            <div style="font-size:22px; font-weight:700; color:#c0392b;">${balanceDue != null ? formatCurrency(balanceDue, invoice.currency) : '—'}</div>
            ${stamp}
          </div>
        </div>

        <div style="display:flex; justify-content:space-between; margin-top:32px;">
          <div>
            <div style="font-weight:700; margin-bottom:4px;">${escapeInvoiceHtml(client?.client_name || '')}${client?.company_name ? ` (${escapeInvoiceHtml(client.company_name)})` : ''}</div>
            ${client?.billing_address ? `<div style="color:#6b7280; white-space:pre-line;">${escapeInvoiceHtml(client.billing_address)}</div>` : ''}
          </div>
          <table style="font-size:13px;">
            <tr><td style="padding:2px 12px 2px 0; color:#6b7280;">Invoice Date:</td><td style="padding:2px 0; text-align:right; font-weight:600;">${format(new Date(invoice.issued_date), 'dd/MM/yyyy')}</td></tr>
            ${invoice.payment_terms ? `<tr><td style="padding:2px 12px 2px 0; color:#6b7280;">Terms:</td><td style="padding:2px 0; text-align:right; font-weight:600;">${escapeInvoiceHtml(PAYMENT_TERMS_LABELS[invoice.payment_terms] || invoice.payment_terms)}</td></tr>` : ''}
            ${invoice.due_date ? `<tr><td style="padding:2px 12px 2px 0; color:#6b7280;">Due Date:</td><td style="padding:2px 0; text-align:right; font-weight:600;">${format(new Date(invoice.due_date), 'dd/MM/yyyy')}</td></tr>` : ''}
          </table>
        </div>

        <div style="margin-top:24px;">${tableHtml}</div>

        ${amount ? `<p style="text-align:right; margin-top:8px; color:#6b7280; font-size:12px;">Total In Words: <strong style="color:#1f2937;">Indian Rupee ${escapeInvoiceHtml(numberToIndianWords(amount.total_amount))} Only</strong></p>` : ''}

        ${amount && amount.amount_paid > 0 ? `
        <div style="display:flex; justify-content:flex-end; margin-top:16px;">
          <table style="font-size:13px; min-width:260px; background:#f9fafb; border-radius:6px; padding:4px;">
            <tr><td colspan="2" style="padding:6px 12px 2px; font-weight:700;">Payment Received</td></tr>
            ${paymentSummary ? `<tr><td style="padding:4px 12px; color:#6b7280;">${paymentSummary.count > 1 ? 'Last Payment Date' : 'Payment Date'}</td><td style="padding:4px 12px; text-align:right; font-weight:600;">${format(new Date(paymentSummary.lastPaymentDate), 'dd/MM/yyyy')}</td></tr>` : ''}
            <tr><td style="padding:4px 12px; color:#6b7280;">Paid</td><td style="padding:4px 12px; text-align:right; font-weight:600;">${fmt(amount.amount_paid - (paymentSummary?.taxDeducted || 0))}</td></tr>
            ${paymentSummary && paymentSummary.taxDeducted > 0 ? `<tr><td style="padding:4px 12px; color:#6b7280;">Tax Deducted (TDS)</td><td style="padding:4px 12px; text-align:right; font-weight:600;">${fmt(paymentSummary.taxDeducted)}</td></tr>` : ''}
            <tr><td style="padding:6px 12px; font-weight:700; border-top:1px solid #e5e7eb;">Balance Due</td><td style="padding:6px 12px; text-align:right; font-weight:700; border-top:1px solid #e5e7eb;">${fmt(balanceDue ?? 0)}</td></tr>
          </table>
        </div>` : ''}

        <p style="margin-top:32px; color:#374151;">Thank you for your business! Please make the payment by the due date noted above. ${escapeInvoiceHtml(invoiceSettings?.payment_instructions || '')}</p>

        ${bankRows ? `
        <div style="margin-top:16px;">
          <div style="font-weight:700; margin-bottom:4px;">Bank Transfer Details</div>
          <div style="color:#374151;">${bankRows}</div>
        </div>` : ''}

        ${invoice.notes ? `<p style="margin-top:16px; color:#6b7280;">${escapeInvoiceHtml(invoice.notes)}</p>` : ''}

        ${termsItems.length > 0 ? `
        <div style="margin-top:24px; padding-top:16px; border-top:1px solid #e5e7eb; font-size:11px; color:#6b7280;">
          <div style="font-weight:700; margin-bottom:6px;">Terms and Conditions</div>
          <ol style="margin:0; padding-left:18px;">
            ${termsItems.map((t) => `<li style="margin-bottom:4px;">${escapeInvoiceHtml(t)}</li>`).join('')}
          </ol>
        </div>` : ''}
      </div>
    `;
    return html;
  };

  const handleDownloadPdf = async (invoice: Invoice) => {
    if (!canViewFinancials) {
      toast.error('You need financial access to download invoices');
      return;
    }
    try {
      await exportToPdf(buildInvoicePdfHtml(invoice), `${invoice.invoice_number}.pdf`);
    } catch (error: unknown) {
      toast.error('Failed to generate PDF: ' + (error instanceof Error ? error.message : String(error)));
    }
  };

  const handlePreview = (invoice: Invoice) => setPreviewInvoice(invoice);

  const invoiceSortValue = (inv: Invoice, key: InvoiceSortKey): string | number => {
    switch (key) {
      case 'invoice_number': return inv.invoice_number;
      case 'client': return getClientName(inv.client_id);
      case 'status': return inv.status;
      case 'due_date': return inv.due_date || '';
      case 'issued_date': return inv.issued_date;
      case 'amount': return amountsByInvoice.get(inv.id)?.total_amount ?? -1;
    }
  };

  const filteredInvoices = invoices
    .filter((inv) => {
      const clientName = getClientName(inv.client_id).toLowerCase();
      const matchesSearch = clientName.includes(searchQuery.toLowerCase()) || inv.invoice_number.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesStatus = statusFilter === 'all'
        || (statusFilter === 'overdue' ? isInvoiceOverdue(inv) : inv.status === statusFilter);
      return matchesSearch && matchesStatus;
    })
    .sort((a, b) => {
      const cmp = compareValues(invoiceSortValue(a, invoiceSort.key), invoiceSortValue(b, invoiceSort.key));
      return invoiceSort.direction === 'asc' ? cmp : -cmp;
    });
  const invoicesPagination = usePagination(filteredInvoices, DEFAULT_PAGE_SIZE);

  const clientProjects = projects.filter((p) => p.client_id === form.client_id);
  const clientContracts = contracts.filter((c) => c.client_id === form.client_id || !form.client_id);

  if (permLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!can('invoices', 'read')) {
    return (
      <div className="space-y-6 p-4 sm:p-6 lg:p-8">
        <PageHeader title="Accounts" description="Bill clients, track payments, and log business expenses" />
        <NoAccessState moduleLabel="invoices" />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title="Accounts"
        description="Bill clients, track payments, and log business expenses"
      />

      <Tabs defaultValue="overview">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="overview" className="px-2.5 text-xs sm:px-3 sm:text-sm">Overview</TabsTrigger>
          <TabsTrigger value="transactions" className="px-2.5 text-xs sm:px-3 sm:text-sm">Transactions</TabsTrigger>
          <TabsTrigger value="tax" className="px-2.5 text-xs sm:px-3 sm:text-sm">Tax Deductions</TabsTrigger>
          <TabsTrigger value="expenses" className="px-2.5 text-xs sm:px-3 sm:text-sm">Expenses</TabsTrigger>
          <TabsTrigger value="invoices" className="px-2.5 text-xs sm:px-3 sm:text-sm">Invoices</TabsTrigger>
          <TabsTrigger value="recurring" className="px-2.5 text-xs sm:px-3 sm:text-sm">Recurring</TabsTrigger>
          <TabsTrigger value="items" className="px-2.5 text-xs sm:px-3 sm:text-sm">Items</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <AccountsOverview />
        </TabsContent>

        <TabsContent value="transactions">
          <TransactionsLedger />
        </TabsContent>

        <TabsContent value="tax">
          <TaxDeductions />
        </TabsContent>

        <TabsContent value="expenses">
          <Expenses />
        </TabsContent>

        <TabsContent value="invoices" className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search by invoice number or client..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-11"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="draft">Draft</SelectItem>
            <SelectItem value="sent">Sent</SelectItem>
            <SelectItem value="partial">Partially Paid</SelectItem>
            <SelectItem value="overdue">Overdue</SelectItem>
            <SelectItem value="paid">Paid</SelectItem>
            <SelectItem value="void">Void</SelectItem>
          </SelectContent>
        </Select>
        <RequirePermission module="invoices" action="create">
          <Button onClick={openCreateDialog}>
            <Plus className="mr-2 h-4 w-4" />
            New Invoice
          </Button>
        </RequirePermission>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      ) : filteredInvoices.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No invoices yet"
          description="Create your first invoice, or generate one from an approved contract."
        />
      ) : (
        <Card>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableTableHead label="Invoice" sortKey="invoice_number" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} />
                  <SortableTableHead label="Client" sortKey="client" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} className="hidden sm:table-cell" />
                  <SortableTableHead label="Status" sortKey="status" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} />
                  <SortableTableHead label="Due" sortKey="due_date" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} className="hidden md:table-cell" />
                  <SortableTableHead label="Invoice Date" sortKey="issued_date" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} className="hidden lg:table-cell" />
                  <SortableTableHead label="Amount" sortKey="amount" sort={invoiceSort} onSort={(key) => setInvoiceSort((prev) => toggleSort(prev, key))} className="text-right" align="right" />
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoicesPagination.pageItems.map((invoice) => {
                  const amount = amountsByInvoice.get(invoice.id);
                  const isOverdue = isInvoiceOverdue(invoice);
                  const balanceDue = amount ? amount.total_amount - amount.amount_paid : null;
                  return (
                    <TableRow key={invoice.id}>
                      <TableCell className="font-medium">
                        <span className="whitespace-nowrap">{invoice.invoice_number}</span>
                        {/* Client and due date move under the number on small screens. */}
                        <div className="mt-0.5 text-xs font-normal text-muted-foreground sm:hidden">
                          {getClientName(invoice.client_id)}
                          {invoice.due_date && ` · Due ${format(new Date(invoice.due_date), 'd MMM')}`}
                        </div>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        <Link to={`/clients/${invoice.client_id}`} className="hover:text-primary hover:underline">
                          {getClientName(invoice.client_id)}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={(isOverdue ? 'overdue' : invoice.status) as 'draft' | 'sent' | 'partial' | 'paid' | 'void' | 'overdue'} />
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                        {invoice.due_date ? format(new Date(invoice.due_date), 'MMM d, yyyy') : '—'}
                      </TableCell>
                      <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                        {format(new Date(invoice.issued_date), 'MMM d, yyyy')}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
                        {canViewFinancials
                          ? (amount
                              ? (invoice.status === 'partial' && balanceDue != null ? `${formatCurrency(balanceDue)} due` : formatCurrency(amount.total_amount))
                              : <span className="text-xs font-normal text-muted-foreground italic">Needs amount</span>)
                          : '••••••'}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="More actions">
                              <MoreHorizontal className="h-4 w-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => handlePreview(invoice)}>
                              <Eye className="mr-2 h-4 w-4" />
                              Preview
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => handleDownloadPdf(invoice)}>
                              <Download className="mr-2 h-4 w-4" />
                              Download PDF
                            </DropdownMenuItem>
                            <RequirePermission module="invoices" action="update">
                              {invoice.status !== 'void' && invoice.status !== 'paid' && (
                                <DropdownMenuItem onClick={() => openEditDialog(invoice)}>
                                  <Pencil className="mr-2 h-4 w-4" />
                                  Edit
                                </DropdownMenuItem>
                              )}
                              {(invoice.status === 'sent' || invoice.status === 'partial') && (
                                <DropdownMenuItem onClick={() => handleSend(invoice, 'reminder')}>
                                  <BellRing className="mr-2 h-4 w-4" />
                                  Send Payment Reminder
                                </DropdownMenuItem>
                              )}
                              {invoice.status === 'draft' && (
                                <DropdownMenuItem onClick={() => handleSend(invoice)}>
                                  <Send className="mr-2 h-4 w-4" />
                                  Send to Client
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onClick={() => openLinkDialog(invoice)}>
                                <LinkIcon className="mr-2 h-4 w-4" />
                                Copy Share Link
                              </DropdownMenuItem>
                              {canViewFinancials && invoice.status !== 'paid' && invoice.status !== 'void' && (
                                // One action for full and partial payments: the dialog starts at the
                                // full balance, and recording it marks the invoice paid.
                                <DropdownMenuItem onClick={() => openPaymentDialog(invoice)}>
                                  <Wallet className="mr-2 h-4 w-4" />
                                  Record Payment
                                </DropdownMenuItem>
                              )}
                              {invoice.status !== 'void' && (
                                <DropdownMenuSeparator />
                              )}
                              {invoice.status !== 'void' && (
                                <DropdownMenuItem onClick={() => setVoidingId(invoice.id)}>
                                  <Ban className="mr-2 h-4 w-4" />
                                  Void
                                </DropdownMenuItem>
                              )}
                            </RequirePermission>
                            <RequirePermission module="invoices" action="delete">
                              <DropdownMenuItem
                                onClick={() => setDeletingId(invoice.id)}
                                className="text-destructive focus:text-destructive"
                              >
                                <Trash2 className="mr-2 h-4 w-4" />
                                Delete
                              </DropdownMenuItem>
                            </RequirePermission>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
          <TablePagination
            page={invoicesPagination.page}
            pageCount={invoicesPagination.pageCount}
            totalItems={invoicesPagination.totalItems}
            pageSize={DEFAULT_PAGE_SIZE}
            onPageChange={invoicesPagination.setPage}
          />
        </Card>
      )}
        </TabsContent>

        <TabsContent value="recurring">
          <Tabs defaultValue="recurring-invoices">
            <TabsList>
              <TabsTrigger value="recurring-invoices" className="px-2.5 text-xs sm:px-3 sm:text-sm">Invoices</TabsTrigger>
              <TabsTrigger value="recurring-expenses" className="px-2.5 text-xs sm:px-3 sm:text-sm">Expenses</TabsTrigger>
            </TabsList>
            <TabsContent value="recurring-invoices" className="mt-4">
              <RecurringInvoices clients={clients} projects={projects} />
            </TabsContent>
            <TabsContent value="recurring-expenses" className="mt-4">
              <RecurringExpenses projects={projects} />
            </TabsContent>
          </Tabs>
        </TabsContent>

        <TabsContent value="items">
          <InvoiceItemsCatalog />
        </TabsContent>
      </Tabs>

      {/* Create/Edit Dialog */}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-3xl xl:max-w-5xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Invoice' : 'New Invoice'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Invoice Number *</Label>
                <Input
                  value={form.invoice_number}
                  onChange={(e) => setForm((prev) => ({ ...prev, invoice_number: e.target.value }))}
                  placeholder="e.g. INV-0001"
                />
              </div>
              <div className="space-y-2">
                <Label>Client *</Label>
                <Select value={form.client_id} onValueChange={(value) => setForm((prev) => ({ ...prev, client_id: value, project_id: '', contract_id: '' }))}>
                  <SelectTrigger><SelectValue placeholder="Select client" /></SelectTrigger>
                  <SelectContent>
                    {clients.map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.client_name || c.company_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Project</Label>
                <Select value={form.project_id} onValueChange={(value) => setForm((prev) => ({ ...prev, project_id: value }))}>
                  <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                  <SelectContent>
                    {clientProjects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.project_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Generate from contract</Label>
              <Select value={form.contract_id} onValueChange={applyContractPrefill}>
                <SelectTrigger><SelectValue placeholder="Optional — pre-fills line items from a contract" /></SelectTrigger>
                <SelectContent>
                  {clientContracts.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{contractLabel(c)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label>Invoice Date</Label>
                <Input
                  type="date"
                  value={form.issued_date}
                  onChange={(e) => {
                    const issued_date = e.target.value;
                    setForm((prev) => ({ ...prev, issued_date }));
                    if (form.payment_terms !== 'custom') applyPaymentTerms(form.payment_terms, issued_date);
                  }}
                />
              </div>
              <div className="space-y-2">
                <Label>Terms</Label>
                <Select value={form.payment_terms} onValueChange={(value) => applyPaymentTerms(value)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAYMENT_TERMS.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Due Date</Label>
                <Input type="date" value={form.due_date} onChange={(e) => setForm((prev) => ({ ...prev, due_date: e.target.value, payment_terms: 'custom' }))} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Line Items</Label>
              {editingId && !canViewFinancials ? <HiddenAmountsNote /> : (
                <InvoiceLineItems
                  value={form.cost_breakdown}
                  onChange={(value) => setForm((prev) => ({ ...prev, cost_breakdown: value }))}
                />
              )}
            </div>
            <div className="space-y-2">
              <Label>Notes</Label>
              <Textarea
                placeholder="Payment terms, bank details, etc."
                value={form.notes}
                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
            <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending || !form.client_id || !form.invoice_number.trim()}>
              {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingId ? 'Save Changes' : 'Create Invoice'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <AlertDialog open={!!deletingId} onOpenChange={() => setDeletingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Invoice</AlertDialogTitle>
            <AlertDialogDescription>This action cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deletingId && deleteMutation.mutate(deletingId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Send Email Dialog */}
      <Dialog open={!!sendingInvoice} onOpenChange={(open) => !open && setSendingInvoice(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{sendMode === 'reminder' ? 'Send Payment Reminder' : 'Send Invoice to Client'}</DialogTitle>
            <DialogDescription>
              {sendingInvoice && (
                <>
                  This emails a secure link to view and download invoice{' '}
                  <strong className="text-foreground">{sendingInvoice.invoice_number}</strong> to{' '}
                  <strong className="text-foreground">{getClient(sendingInvoice.client_id)?.email}</strong>.
                </>
              )}
            </DialogDescription>
          </DialogHeader>

          {sendingInvoice && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="invoice-email-subject">Subject</Label>
                <Input
                  id="invoice-email-subject"
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  placeholder="Email subject"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="invoice-email-intro">Message</Label>
                <Textarea
                  id="invoice-email-intro"
                  value={emailIntro}
                  onChange={(e) => setEmailIntro(e.target.value)}
                  rows={5}
                  placeholder="Write a personal note to your client..."
                  className="resize-none"
                />
                <p className="text-xs text-muted-foreground">
                  Invoice details (amount, dates, secure link) are appended automatically.
                </p>
              </div>

              {/* CC Contacts */}
              {(() => {
                const clientEmail = getClient(sendingInvoice.client_id)?.email;
                const ccContacts = selectedClientContacts.filter((c) => c.email && c.email !== clientEmail);
                if (ccContacts.length === 0) return null;
                return (
                  <div className="rounded-md border p-3 space-y-2">
                    <p className="text-sm font-medium flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5" />
                      CC Additional Contacts
                    </p>
                    {ccContacts.map((contact) => (
                      <label key={contact.id} className="flex items-center gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={selectedCcEmails.includes(contact.email!)}
                          onCheckedChange={(checked) => {
                            setSelectedCcEmails((prev) =>
                              checked
                                ? [...prev, contact.email!]
                                : prev.filter((e) => e !== contact.email!)
                            );
                          }}
                        />
                        <span className="truncate">{contact.name}</span>
                        <span className="text-muted-foreground truncate">({contact.email})</span>
                      </label>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setSendingInvoice(null)} disabled={isSending}>
              Cancel
            </Button>
            <Button onClick={confirmSend} disabled={isSending || !emailSubject.trim()}>
              {isSending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Sending...
                </>
              ) : (
                <>
                  <Send className="mr-2 h-4 w-4" />
                  Send
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Void Confirmation */}
      <AlertDialog open={!!voidingId} onOpenChange={() => setVoidingId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Void Invoice</AlertDialogTitle>
            <AlertDialogDescription>
              The invoice number stays reserved for your records, but the invoice is marked void and no longer counted as outstanding.
              {(() => {
                const inv = invoices.find((i) => i.id === voidingId);
                const amount = inv ? amountsByInvoice.get(inv.id) : undefined;
                return amount && amount.amount_paid > 0
                  ? ' This invoice has recorded payments — voiding it does not reverse or refund them.'
                  : '';
              })()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => voidingId && voidMutation.mutate(voidingId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {voidMutation.isPending ? 'Voiding...' : 'Void Invoice'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Record Payment Dialog */}
      <Dialog open={!!payingInvoice} onOpenChange={(open) => !open && !isRecordingPayment && setPayingInvoice(null)}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record Payment</DialogTitle>
          </DialogHeader>
          {payingInvoice && (() => {
            const amount = amountsByInvoice.get(payingInvoice.id);
            const balanceDue = amount ? amount.total_amount - amount.amount_paid : 0;
            const client = getClient(payingInvoice.client_id);
            return (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Invoice {payingInvoice.invoice_number} — balance due {formatCurrency(balanceDue)}
                </p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Amount Received</Label>
                    <Input
                      type="number"
                      min={0}
                      step={0.01}
                      value={paymentAmountInput}
                      onChange={(e) => setPaymentAmountInput(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Bank Charges</Label>
                    <Input
                      type="number"
                      min={0}
                      step={0.01}
                      value={bankChargesInput}
                      onChange={(e) => setBankChargesInput(e.target.value)}
                    />
                  </div>
                </div>
                {(() => {
                  const taxWithheld = taxDeductedInput ? parseFloat(taxAmountInput) || 0 : 0;
                  const settled = (parseFloat(paymentAmountInput) || 0) + taxWithheld;
                  const remaining = balanceDue - settled;
                  if (settled <= 0) return null;
                  if (remaining <= 0.005) {
                    return (
                      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                        Settles the full balance. The invoice will be marked as paid.
                      </p>
                    );
                  }
                  return (
                    <p className="text-xs text-muted-foreground">
                      Partial payment: {formatCurrency(remaining)} will remain due.{' '}
                      <button
                        type="button"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        onClick={() => setPaymentAmountInput(Math.max(balanceDue - taxWithheld, 0).toFixed(2))}
                      >
                        Record full balance
                      </button>
                    </p>
                  );
                })()}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Date</Label>
                    <Input
                      type="date"
                      value={paymentDateInput}
                      onChange={(e) => setPaymentDateInput(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Payment Mode</Label>
                    <Select value={paymentModeInput} onValueChange={setPaymentModeInput}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PAYMENT_MODES.map((m) => (
                          <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="tax-deducted">Tax deducted?</Label>
                    <Switch id="tax-deducted" checked={taxDeductedInput} onCheckedChange={setTaxDeductedInput} />
                  </div>
                  {taxDeductedInput && (
                    <>
                      <Input
                        type="number"
                        min={0}
                        step={0.01}
                        placeholder="Tax amount deducted"
                        value={taxAmountInput}
                        onChange={(e) => setTaxAmountInput(e.target.value)}
                      />
                      <p className="text-xs text-muted-foreground">
                        Settles {formatCurrency((parseFloat(paymentAmountInput) || 0) + (parseFloat(taxAmountInput) || 0))} against this invoice
                        ({formatCurrency(parseFloat(paymentAmountInput) || 0)} received + {formatCurrency(parseFloat(taxAmountInput) || 0)} tax withheld).
                      </p>
                    </>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Reference #</Label>
                  <Input
                    placeholder="Transaction / cheque number"
                    value={referenceNumberInput}
                    onChange={(e) => setReferenceNumberInput(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Notes</Label>
                  <Textarea
                    value={paymentNotesInput}
                    onChange={(e) => setPaymentNotesInput(e.target.value)}
                    rows={2}
                  />
                </div>
                <div className="space-y-3 rounded-md border p-3">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="send-thank-you">Send a "Thank You" note</Label>
                    <Switch id="send-thank-you" checked={sendThankYou} onCheckedChange={setSendThankYou} disabled={!client?.email} />
                  </div>
                  {sendThankYou && client?.email && (
                    <>
                      <p className="text-xs text-muted-foreground">Send to: {client.client_name} ({client.email})</p>
                      <Textarea
                        value={thankYouMessage}
                        onChange={(e) => setThankYouMessage(e.target.value)}
                        rows={3}
                      />
                    </>
                  )}
                  {!client?.email && (
                    <p className="text-xs text-muted-foreground">This client has no email on file, so no note can be sent.</p>
                  )}
                </div>
              </div>
            );
          })()}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayingInvoice(null)} disabled={isRecordingPayment}>Cancel</Button>
            <Button onClick={confirmRecordPayment} disabled={isRecordingPayment}>
              {isRecordingPayment && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Record Payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Preview Dialog */}
      <Dialog open={!!previewInvoice} onOpenChange={(open) => !open && setPreviewInvoice(null)}>
        <DialogContent className="max-w-4xl h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle>Preview — {previewInvoice?.invoice_number}</DialogTitle>
          </DialogHeader>
          {previewInvoice && (
            <iframe
              title="Invoice preview"
              // No scripts, and a unique origin: the preview can't reach the app's session.
              sandbox=""
              srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;">${buildInvoicePdfHtml(previewInvoice)}</body></html>`}
              className="w-full flex-1 min-h-0 border rounded-md bg-white"
            />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreviewInvoice(null)}>Close</Button>
            <Button onClick={() => previewInvoice && handleDownloadPdf(previewInvoice)}>
              <Download className="mr-2 h-4 w-4" />
              Download PDF
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Share Link Dialog */}
      <Dialog open={!!linkInvoice} onOpenChange={(open) => { if (!open) { setLinkInvoice(null); setPortalAccess(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Share Invoice {linkInvoice?.invoice_number}</DialogTitle>
          </DialogHeader>
          {isLoadingLink ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : portalAccess ? (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Portal Link</Label>
                <div className="flex gap-2">
                  <Input readOnly value={portalAccess.link} className="font-mono text-xs" />
                  <Button type="button" variant="outline" size="icon" onClick={() => copyToClipboard(portalAccess.link, 'Link')}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>Access Password</Label>
                {portalAccess.password ? (
                  <div className="flex gap-2">
                    <Input readOnly value={portalAccess.password} className="font-mono" />
                    <Button type="button" variant="outline" size="icon" onClick={() => copyToClipboard(portalAccess.password!, 'Password')}>
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">
                      This link already exists — its password was only shown once, when the link was first created (e.g. via "Send to Client"). Regenerate to get a new link and password.
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={regenerateLink}>
                      <RefreshCw className="mr-2 h-4 w-4" />
                      Regenerate Link &amp; Password
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => { setLinkInvoice(null); setPortalAccess(null); }}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
