-- AMCs: hours included each year, a rate for extra hours, and invoicing the
-- extra work. Hours aren't money, so anyone who can see contracts sees them;
-- the rate is kept apart so row-level security can hide it from members
-- without financial access.
CREATE TABLE public.amc_terms (
  contract_id uuid PRIMARY KEY REFERENCES public.contracts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  included_hours numeric NOT NULL CHECK (included_hours > 0)
);
COMMENT ON COLUMN public.amc_terms.included_hours IS 'Hours per contract year. Unused hours do not carry over.';

CREATE TABLE public.amc_rates (
  contract_id uuid PRIMARY KEY REFERENCES public.contracts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  extra_hour_rate numeric NOT NULL CHECK (extra_hour_rate >= 0)
);

CREATE INDEX amc_terms_user_id_idx ON public.amc_terms (user_id);
CREATE INDEX amc_rates_user_id_idx ON public.amc_rates (user_id);

ALTER TABLE public.amc_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.amc_rates ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.amc_terms, public.amc_rates FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.amc_terms, public.amc_rates TO authenticated;
GRANT ALL ON public.amc_terms, public.amc_rates TO service_role;

CREATE POLICY "View AMC terms" ON public.amc_terms FOR SELECT TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'contracts', 'read'));
CREATE POLICY "Create AMC terms" ON public.amc_terms FOR INSERT TO authenticated
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND (public.has_permission(auth.uid(), user_id, 'contracts', 'create') OR public.has_permission(auth.uid(), user_id, 'contracts', 'update')));
CREATE POLICY "Update AMC terms" ON public.amc_terms FOR UPDATE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'contracts', 'update'))
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'contracts', 'update'));
CREATE POLICY "Delete AMC terms" ON public.amc_terms FOR DELETE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'contracts', 'update'));

CREATE POLICY "View AMC rates" ON public.amc_rates FOR SELECT TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'contracts', 'read') AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Create AMC rates" ON public.amc_rates FOR INSERT TO authenticated
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND (public.has_permission(auth.uid(), user_id, 'contracts', 'create') OR public.has_permission(auth.uid(), user_id, 'contracts', 'update'))
    AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Update AMC rates" ON public.amc_rates FOR UPDATE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'contracts', 'update') AND public.can_view_financials(auth.uid(), user_id))
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'contracts', 'update') AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Delete AMC rates" ON public.amc_rates FOR DELETE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'contracts', 'update') AND public.can_view_financials(auth.uid(), user_id));

CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE ON public.amc_terms
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('contract_id', 'contracts');
CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE ON public.amc_rates
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('contract_id', 'contracts');

-- ---------------------------------------------------------------------------
-- Logged work: covered by the AMC, or billed on top of it
-- ---------------------------------------------------------------------------
ALTER TABLE public.timesheets
  ADD COLUMN billing text NOT NULL DEFAULT 'included' CHECK (billing IN ('included', 'extra')),
  ADD COLUMN invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.timesheets.invoice_id IS 'The invoice that billed this work as extra AMC hours. Set by create_extra_hours_invoice().';
CREATE INDEX timesheets_invoice_id_idx ON public.timesheets (invoice_id) WHERE invoice_id IS NOT NULL;

DROP TRIGGER IF EXISTS enforce_same_workspace_refs ON public.timesheets;
CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE OF user_id, project_id, invoice_id ON public.timesheets
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('project_id', 'projects', 'invoice_id', 'invoices');

-- Creates the invoice and marks the work as billed together, so extra hours
-- can't be billed twice or left unbilled. Runs with the caller's permissions.
CREATE FUNCTION public.create_extra_hours_invoice(
  _task_ids uuid[],
  _client_id uuid,
  _project_id uuid,
  _contract_id uuid,
  _issued_date date,
  _payment_terms text,
  _due_date date,
  _notes text,
  _cost_breakdown text,
  _total_amount numeric,
  _invoice_number text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  _invoice_id uuid;
  _marked integer;
BEGIN
  IF COALESCE(cardinality(_task_ids), 0) = 0 THEN
    RAISE EXCEPTION 'There is no extra work to invoice';
  END IF;

  _invoice_id := public.create_invoice(_client_id, _project_id, _contract_id, _issued_date, _payment_terms,
    _due_date, _notes, _cost_breakdown, _total_amount, _invoice_number);

  UPDATE public.timesheets t
  SET invoice_id = _invoice_id, status = 'billed'
  FROM public.contracts c
  WHERE c.id = _contract_id AND c.client_id = _client_id AND c.contract_type = 'amc'
    AND t.project_id = c.project_id AND t.id = ANY (_task_ids)
    AND t.billing = 'extra' AND t.status = 'completed' AND t.invoice_id IS NULL;
  GET DIAGNOSTICS _marked = ROW_COUNT;

  IF _marked <> (SELECT count(DISTINCT id) FROM unnest(_task_ids) AS id) THEN
    RAISE EXCEPTION 'Some of this work was already invoiced or has changed. Open the AMC and try again.';
  END IF;

  RETURN _invoice_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_extra_hours_invoice(uuid[], uuid, uuid, uuid, date, text, date, text, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_extra_hours_invoice(uuid[], uuid, uuid, uuid, date, text, date, text, text, numeric, text) TO authenticated;

-- Deleting or voiding that invoice makes the work billable again.
CREATE FUNCTION public.release_extra_hours()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.timesheets SET invoice_id = NULL, status = 'completed' WHERE invoice_id = OLD.id;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.release_extra_hours() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER release_extra_hours_on_delete
  BEFORE DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.release_extra_hours();
CREATE TRIGGER release_extra_hours_on_void
  AFTER UPDATE OF status ON public.invoices
  FOR EACH ROW WHEN (NEW.status = 'void' AND OLD.status IS DISTINCT FROM 'void')
  EXECUTE FUNCTION public.release_extra_hours();
