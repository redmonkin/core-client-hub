-- Closes gaps between what a team member's permissions say and what the
-- database let them do. Safe to apply while the previous app version is live;
-- the follow-up (20261224110000) needs the new app version first.

-- 1. Amounts ------------------------------------------------------------------
-- The only way for a signed-in user to read cost breakdowns and contract values
-- once direct column access is revoked. Rows the caller may not see, or may not
-- see the money on, are simply left out.
CREATE OR REPLACE FUNCTION public.get_document_amounts(_kind text, _ids uuid[])
RETURNS TABLE(id uuid, cost_breakdown text, value numeric)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _module text := CASE _kind
    WHEN 'proposals' THEN 'proposals'
    WHEN 'contracts' THEN 'contracts'
    WHEN 'invoices' THEN 'invoices'
    WHEN 'recurring_invoices' THEN 'invoices'
  END;
BEGIN
  IF _module IS NULL THEN
    RAISE EXCEPTION 'unknown document kind';
  END IF;

  RETURN QUERY EXECUTE format(
    'SELECT d.id, d.cost_breakdown, %s
     FROM public.%I d
     WHERE d.id = ANY($1)
       AND d.user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
       AND public.has_permission(auth.uid(), d.user_id, $2, ''read'')
       AND public.can_view_financials(auth.uid(), d.user_id)',
    CASE WHEN _kind = 'contracts' THEN 'd.value::numeric' ELSE 'NULL::numeric' END,
    _kind
  ) USING _ids, _module;
END;
$$;
REVOKE ALL ON FUNCTION public.get_document_amounts(text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_document_amounts(text, uuid[]) TO authenticated, service_role;

-- The figures for a document about to be emailed. Clients get the PDF as an
-- attachment, so whoever may send a document gets its amounts for that, even
-- without financial access. Read-only members don't.
CREATE OR REPLACE FUNCTION public.get_sending_amounts(_kind text, _id uuid)
RETURNS TABLE(
  cost_breakdown text, value numeric, total_amount numeric, amount_paid numeric,
  tax_deducted numeric, payment_count integer, last_payment_date date
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _owner uuid;
  _cost text;
  _value numeric;
BEGIN
  IF _kind = 'proposals' THEN
    SELECT d.user_id, d.cost_breakdown INTO _owner, _cost FROM public.proposals d WHERE d.id = _id;
  ELSIF _kind = 'contracts' THEN
    SELECT d.user_id, d.cost_breakdown, d.value INTO _owner, _cost, _value FROM public.contracts d WHERE d.id = _id;
  ELSIF _kind = 'invoices' THEN
    SELECT d.user_id, d.cost_breakdown INTO _owner, _cost FROM public.invoices d WHERE d.id = _id;
  ELSE
    RAISE EXCEPTION 'unknown document kind';
  END IF;

  IF _owner IS NULL
    OR _owner NOT IN (SELECT public.get_accessible_user_ids(auth.uid()))
    OR NOT coalesce(public.has_permission(auth.uid(), _owner, _kind, 'update'), false)
  THEN
    RETURN;
  END IF;

  IF _kind = 'invoices' THEN
    RETURN QUERY
      SELECT _cost, NULL::numeric, a.total_amount::numeric, a.amount_paid::numeric,
             p.tax, coalesce(p.n, 0), p.last_date
      FROM (SELECT 1) AS one
      LEFT JOIN public.invoice_amounts a ON a.invoice_id = _id
      LEFT JOIN (
        SELECT sum(coalesce(ip.tax_deducted_amount, 0))::numeric AS tax, count(*)::integer AS n,
               max(ip.payment_date)::date AS last_date
        FROM public.invoice_payments ip WHERE ip.invoice_id = _id
      ) p ON true;
  ELSE
    RETURN QUERY SELECT _cost, _value, NULL::numeric, NULL::numeric, NULL::numeric, 0, NULL::date;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.get_sending_amounts(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sending_amounts(text, uuid) TO authenticated, service_role;

-- Someone who can't see the amounts can still edit the rest of a document;
-- saving it must not wipe or change figures they were never shown.
CREATE OR REPLACE FUNCTION public.guard_document_amounts()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'A document cannot be moved to another workspace'
      USING ERRCODE = '42501';
  END IF;
  IF NOT public.can_view_financials(auth.uid(), OLD.user_id) THEN
    NEW.cost_breakdown := OLD.cost_breakdown;
    IF TG_TABLE_NAME = 'contracts' THEN
      NEW.value := OLD.value;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['proposals', 'contracts', 'invoices', 'recurring_invoices'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_document_amounts ON public.%I', _table);
    EXECUTE format(
      'CREATE TRIGGER guard_document_amounts BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.guard_document_amounts()', _table);
  END LOOP;
END;
$$;

-- 2. Client links -------------------------------------------------------------
-- A link lets whoever holds it answer as the client, so reading or making one
-- takes the same permission as sending the document.
DO $$
DECLARE
  _doc text;
  _policy record;
  _check text;
BEGIN
  FOREACH _doc IN ARRAY ARRAY['proposal', 'contract', 'invoice'] LOOP
    FOR _policy IN
      SELECT policyname FROM pg_policies
      WHERE schemaname = 'public' AND tablename = _doc || '_access_tokens'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', _policy.policyname, _doc || '_access_tokens');
    END LOOP;

    _check := format(
      'EXISTS (SELECT 1 FROM public.%1$I d WHERE d.id = %2$I.%3$I
         AND d.user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
         AND public.has_permission(auth.uid(), d.user_id, %1$L, ''update''))',
      _doc || 's', _doc || '_access_tokens', _doc || '_id');

    EXECUTE format('CREATE POLICY "Members who can send can view links" ON public.%I
      FOR SELECT TO authenticated USING (%s)', _doc || '_access_tokens', _check);
    EXECUTE format('CREATE POLICY "Members who can send can create links" ON public.%I
      FOR INSERT TO authenticated WITH CHECK (%s)', _doc || '_access_tokens', _check);
    EXECUTE format('CREATE POLICY "Members who can send can delete links" ON public.%I
      FOR DELETE TO authenticated USING (%s)', _doc || '_access_tokens', _check);
  END LOOP;
END;
$$;

-- 3. Files --------------------------------------------------------------------
-- Files live under "<workspace owner id>/...". True when the caller has any of
-- _actions on _module in that workspace (and financial access, if asked for).
CREATE OR REPLACE FUNCTION public.can_access_workspace_file(
  _path text, _module text, _actions text[], _needs_financials boolean DEFAULT false
)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.get_accessible_user_ids(auth.uid()) AS o(owner_id)
    WHERE o.owner_id::text = split_part(_path, '/', 1)
      AND EXISTS (
        SELECT 1 FROM unnest(_actions) AS a(action)
        WHERE public.has_permission(auth.uid(), o.owner_id, _module, a.action)
      )
      AND (NOT _needs_financials OR public.can_view_financials(auth.uid(), o.owner_id))
  )
$$;
REVOKE ALL ON FUNCTION public.can_access_workspace_file(text, text, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_workspace_file(text, text, text[], boolean) TO authenticated, service_role;

DO $$
DECLARE
  _policy record;
  _bucket record;
BEGIN
  FOR _policy IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND coalesce(qual, '') || coalesce(with_check, '')
          ~ '''(contract-files|expense-receipts|project-attachments|signatures)'''
  LOOP
    EXECUTE format('DROP POLICY %I ON storage.objects', _policy.policyname);
  END LOOP;

  FOR _bucket IN
    SELECT * FROM (VALUES
      ('contract-files', 'contracts', false),
      ('expense-receipts', 'invoices', true),
      ('project-attachments', 'notes', false)
    ) AS b(id, module, financials)
  LOOP
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = %L AND public.can_access_workspace_file(name, %L, ARRAY[''read''], %L))',
      _bucket.id || ': view with permission', _bucket.id, _bucket.module, _bucket.financials);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = %L AND public.can_access_workspace_file(name, %L, ARRAY[''create'', ''update''], %L))',
      _bucket.id || ': upload with permission', _bucket.id, _bucket.module, _bucket.financials);
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO authenticated
      USING (bucket_id = %L AND public.can_access_workspace_file(name, %L, ARRAY[''update''], %L))',
      _bucket.id || ': replace with permission', _bucket.id, _bucket.module, _bucket.financials);
    -- Editing a contract or expense can swap its file, so update covers removal too.
    EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO authenticated
      USING (bucket_id = %L AND public.can_access_workspace_file(name, %L, ARRAY[''update'', ''delete''], %L))',
      _bucket.id || ': remove with permission', _bucket.id, _bucket.module, _bucket.financials);
  END LOOP;

  -- Signatures are only ever written by the client portal (service role).
  CREATE POLICY "signatures: view with permission" ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'signatures' AND public.can_access_workspace_file(name, 'contracts', ARRAY['read']));
  CREATE POLICY "signatures: remove with permission" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'signatures' AND public.can_access_workspace_file(name, 'contracts', ARRAY['delete']));
END;
$$;

-- The records that point at note attachments follow the same rule.
DO $$
DECLARE
  _policy record;
BEGIN
  FOR _policy IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'project_note_attachments' AND cmd IN ('INSERT', 'DELETE')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.project_note_attachments', _policy.policyname);
  END LOOP;
END;
$$;
CREATE POLICY "Members who can write notes can attach files" ON public.project_note_attachments
  FOR INSERT TO authenticated WITH CHECK (EXISTS (
    SELECT 1 FROM public.project_notes n WHERE n.id = project_note_attachments.note_id
      AND n.user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
      AND (public.has_permission(auth.uid(), n.user_id, 'notes', 'create')
        OR public.has_permission(auth.uid(), n.user_id, 'notes', 'update'))));
CREATE POLICY "Members who can edit notes can remove files" ON public.project_note_attachments
  FOR DELETE TO authenticated USING (EXISTS (
    SELECT 1 FROM public.project_notes n WHERE n.id = project_note_attachments.note_id
      AND n.user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
      AND (public.has_permission(auth.uid(), n.user_id, 'notes', 'update')
        OR public.has_permission(auth.uid(), n.user_id, 'notes', 'delete'))));

-- 4. Branding -----------------------------------------------------------------
-- Everyone in the workspace reads it; only the owner and admins change it.
DO $$
DECLARE
  _policy record;
BEGIN
  FOR _policy IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'branding_settings' AND cmd IN ('INSERT', 'UPDATE', 'DELETE')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.branding_settings', _policy.policyname);
  END LOOP;
END;
$$;
CREATE POLICY "Owner and admins can create branding" ON public.branding_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.get_workspace_role(auth.uid(), user_id) IN ('owner', 'admin'));
CREATE POLICY "Owner and admins can update branding" ON public.branding_settings
  FOR UPDATE TO authenticated
  USING (public.get_workspace_role(auth.uid(), user_id) IN ('owner', 'admin'))
  WITH CHECK (public.get_workspace_role(auth.uid(), user_id) IN ('owner', 'admin'));
CREATE POLICY "Owner and admins can delete branding" ON public.branding_settings
  FOR DELETE TO authenticated
  USING (public.get_workspace_role(auth.uid(), user_id) IN ('owner', 'admin'));

-- 5. Client portal ------------------------------------------------------------
-- "Request changes" on a proposal sets this status, which the original check
-- (written before the feature) rejected. Contracts already allow it.
ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_status_check;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_status_check
  CHECK (status IN ('draft', 'sent', 'approved', 'rejected', 'change_requested'));
