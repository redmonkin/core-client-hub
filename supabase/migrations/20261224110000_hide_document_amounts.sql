-- Apply only once an app version that reads amounts through
-- get_document_amounts() is live: older versions `select *` from these tables,
-- which fails after this.
--
-- Row-level security can't hide a column, so direct reads of the amounts are
-- revoked. A column added to one of these tables later needs its own
-- GRANT SELECT (column) ... TO authenticated.
DO $$
DECLARE
  _table text;
  _columns text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['proposals', 'contracts', 'invoices', 'recurring_invoices'] LOOP
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO _columns
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = _table
      AND column_name <> 'cost_breakdown'
      AND NOT (_table = 'contracts' AND column_name = 'value');

    EXECUTE format('REVOKE SELECT ON public.%I FROM anon, authenticated', _table);
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO authenticated', _columns, _table);
  END LOOP;
END;
$$;
