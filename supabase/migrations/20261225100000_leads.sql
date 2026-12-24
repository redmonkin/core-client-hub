-- Leads: enquiries tracked from first contact to won or lost, before they
-- become clients. Winning one creates the client and project (convert_lead).

-- ---------------------------------------------------------------------------
-- 1. Permission module
-- ---------------------------------------------------------------------------

ALTER TABLE public.team_member_permissions DROP CONSTRAINT IF EXISTS team_member_permissions_module_check;
ALTER TABLE public.team_member_permissions ADD CONSTRAINT team_member_permissions_module_check
  CHECK (module IN ('leads', 'clients', 'projects', 'proposals', 'contracts', 'templates', 'timesheets', 'invoices', 'notes'));

-- Existing members see every lead; what they can change follows proposals.
INSERT INTO public.team_member_permissions (team_member_id, module, can_create, can_read, can_update, can_delete)
SELECT team_member_id, 'leads', can_create, true, can_update, can_delete
FROM public.team_member_permissions
WHERE module = 'proposals'
ON CONFLICT (team_member_id, module) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  contact_name text NOT NULL,
  company_name text,
  email text,
  phone text,
  source text NOT NULL DEFAULT 'other'
    CHECK (source IN ('portfolio', 'referral', 'past-client', 'website', 'social', 'whatsapp', 'other')),
  project_type text NOT NULL DEFAULT 'one-time'
    CHECK (project_type IN ('one-time', 'amc', 'retainer', 'hourly')),
  details text,
  stage text NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'discovery', 'proposal', 'negotiation', 'won', 'lost')),
  lost_reason text,
  next_step text,
  next_step_date date,
  file_url text,
  file_name text,
  file_type text,
  client_id uuid REFERENCES public.clients(id) ON DELETE SET NULL,
  project_id uuid REFERENCES public.projects(id) ON DELETE SET NULL,
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_user_id_idx ON public.leads (user_id, stage);

-- Kept apart from leads so row-level security can hide it from members
-- without financial access.
CREATE TABLE public.lead_amounts (
  lead_id uuid PRIMARY KEY REFERENCES public.leads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  expected_value numeric NOT NULL DEFAULT 0 CHECK (expected_value >= 0)
);

CREATE TABLE public.lead_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  author_id uuid DEFAULT auth.uid(),
  kind text NOT NULL CHECK (kind IN ('note', 'call', 'email', 'meeting', 'step', 'stage')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX lead_activities_lead_id_idx ON public.lead_activities (lead_id, created_at DESC);

ALTER TABLE public.proposals ADD COLUMN lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL;
CREATE INDEX proposals_lead_id_idx ON public.proposals (lead_id);
-- Column-level, because direct table reads are revoked (hide_document_amounts).
GRANT SELECT (lead_id) ON public.proposals TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Access
-- ---------------------------------------------------------------------------

ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_amounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_activities ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.leads, public.lead_amounts, public.lead_activities FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.leads, public.lead_amounts, public.lead_activities TO authenticated;
-- No update of user_id: a lead can't be moved to another workspace. Activities
-- are a log, so they can be added or removed but not rewritten.
GRANT UPDATE (title, contact_name, company_name, email, phone, source, project_type, details, stage,
  lost_reason, next_step, next_step_date, client_id, project_id) ON public.leads TO authenticated;
-- lead_id and user_id are named by an upsert; the policy and trigger hold them to the same workspace.
GRANT UPDATE ON public.lead_amounts TO authenticated;
GRANT ALL ON public.leads, public.lead_amounts, public.lead_activities TO service_role;

CREATE POLICY "View leads" ON public.leads FOR SELECT TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'read'));
CREATE POLICY "Create leads" ON public.leads FOR INSERT TO authenticated
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'create')
    -- Files on a lead come only from the portfolio form.
    AND file_url IS NULL);
CREATE POLICY "Update leads" ON public.leads FOR UPDATE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'update'))
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'update'));
CREATE POLICY "Delete leads" ON public.leads FOR DELETE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'delete'));

CREATE POLICY "View lead amounts" ON public.lead_amounts FOR SELECT TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'leads', 'read') AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Create lead amounts" ON public.lead_amounts FOR INSERT TO authenticated
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND (public.has_permission(auth.uid(), user_id, 'leads', 'create') OR public.has_permission(auth.uid(), user_id, 'leads', 'update'))
    AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Update lead amounts" ON public.lead_amounts FOR UPDATE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'leads', 'update') AND public.can_view_financials(auth.uid(), user_id))
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'leads', 'update') AND public.can_view_financials(auth.uid(), user_id));
CREATE POLICY "Delete lead amounts" ON public.lead_amounts FOR DELETE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid()))
    AND public.has_permission(auth.uid(), user_id, 'leads', 'update') AND public.can_view_financials(auth.uid(), user_id));

CREATE POLICY "View lead activities" ON public.lead_activities FOR SELECT TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'read'));
-- 'stage' entries are written by the trigger below, never by hand.
CREATE POLICY "Log lead activities" ON public.lead_activities FOR INSERT TO authenticated
  WITH CHECK (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'update')
    AND author_id = auth.uid() AND kind <> 'stage');
CREATE POLICY "Delete lead activities" ON public.lead_activities FOR DELETE TO authenticated
  USING (user_id IN (SELECT public.get_accessible_user_ids(auth.uid())) AND public.has_permission(auth.uid(), user_id, 'leads', 'delete'));

CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE OF user_id, client_id, project_id ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('client_id', 'clients', 'project_id', 'projects');
CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE OF user_id, lead_id ON public.lead_amounts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('lead_id', 'leads');
CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE OF user_id, lead_id ON public.lead_activities
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('lead_id', 'leads');
DROP TRIGGER IF EXISTS enforce_same_workspace_refs ON public.proposals;
CREATE TRIGGER enforce_same_workspace_refs
  BEFORE INSERT OR UPDATE OF user_id, client_id, project_id, lead_id ON public.proposals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_same_workspace_refs('client_id', 'clients', 'project_id', 'projects', 'lead_id', 'leads');

-- Files sent with a portfolio enquiry are at <owner>/portfolio-leads/<lead>/...
CREATE POLICY "project-attachments: view lead files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'project-attachments' AND split_part(name, '/', 2) = 'portfolio-leads'
    AND public.can_access_workspace_file(name, 'leads', ARRAY['read'], false));

-- ---------------------------------------------------------------------------
-- 4. Keeping leads up to date
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.lead_stage_label(_stage text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE _stage WHEN 'proposal' THEN 'Proposal sent' ELSE initcap(_stage) END
$$;

CREATE OR REPLACE FUNCTION public.touch_lead()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    NEW.stage_changed_at := now();
    IF NEW.stage <> 'lost' THEN NEW.lost_reason := NULL; END IF;
    IF NEW.stage IN ('won', 'lost') THEN
      NEW.next_step := NULL;
      NEW.next_step_date := NULL;
    END IF;
    INSERT INTO public.lead_activities (lead_id, user_id, author_id, kind, content)
    VALUES (NEW.id, NEW.user_id, auth.uid(), 'stage',
      'Moved from ' || lead_stage_label(OLD.stage) || ' to ' || lead_stage_label(NEW.stage)
      || CASE WHEN NEW.stage = 'lost' AND nullif(trim(NEW.lost_reason), '') IS NOT NULL THEN ': ' || NEW.lost_reason ELSE '' END);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER touch_lead BEFORE UPDATE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.touch_lead();

CREATE OR REPLACE FUNCTION public.notify_new_portfolio_lead()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.notifications (user_id, type, title, message, reference_id, reference_type)
  VALUES (NEW.user_id, 'lead_new', 'New enquiry', NEW.contact_name || ' sent an enquiry from your portfolio: ' || NEW.title, NEW.id, 'lead');
  RETURN NEW;
END;
$$;
CREATE TRIGGER notify_new_portfolio_lead AFTER INSERT ON public.leads
  FOR EACH ROW WHEN (NEW.source = 'portfolio') EXECUTE FUNCTION public.notify_new_portfolio_lead();

-- Sending a lead's proposal moves the lead on and sets a follow-up; the
-- client's answer replaces that follow-up. Security definer: the change may
-- come from the client portal or a member who can't edit leads.
CREATE OR REPLACE FUNCTION public.sync_lead_from_proposal()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.lead_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.lead_id IS NOT DISTINCT FROM OLD.lead_id) THEN
    RETURN NEW;
  END IF;
  UPDATE public.leads SET
    stage = CASE
      WHEN NEW.status = 'sent' AND stage IN ('new', 'contacted', 'discovery') THEN 'proposal'
      WHEN NEW.status = 'change_requested' AND stage IN ('new', 'contacted', 'discovery', 'proposal') THEN 'negotiation'
      ELSE stage END,
    next_step = CASE NEW.status
      WHEN 'sent' THEN 'Follow up on the proposal'
      WHEN 'approved' THEN 'Proposal approved: mark the lead as won'
      WHEN 'change_requested' THEN 'Revise the proposal'
      ELSE 'Proposal declined: follow up or close the lead' END,
    next_step_date = CASE NEW.status WHEN 'sent' THEN current_date + 2 ELSE current_date END
  WHERE id = NEW.lead_id AND user_id = NEW.user_id AND stage NOT IN ('won', 'lost')
    AND NEW.status IN ('sent', 'approved', 'change_requested', 'rejected');
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_lead_from_proposal AFTER INSERT OR UPDATE OF status, lead_id ON public.proposals
  FOR EACH ROW EXECUTE FUNCTION public.sync_lead_from_proposal();

REVOKE EXECUTE ON FUNCTION public.touch_lead(), public.notify_new_portfolio_lead(), public.sync_lead_from_proposal()
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Lead -> client (and project)
-- ---------------------------------------------------------------------------

-- Runs with the caller's own permissions, so it needs whatever creating the
-- client and project by hand would need. All or nothing.
--   _win = false: only make sure there's a client record, to write a proposal.
--   _win = true:  also create the project and mark the lead as won.
CREATE OR REPLACE FUNCTION public.convert_lead(_lead_id uuid, _win boolean, _project_name text DEFAULT NULL)
RETURNS TABLE (client_id uuid, project_id uuid)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  _lead public.leads;
  _client uuid;
  _project uuid;
BEGIN
  SELECT * INTO _lead FROM public.leads WHERE id = _lead_id FOR UPDATE;
  IF _lead.id IS NULL THEN
    RAISE EXCEPTION 'Lead not found, or you can''t edit it' USING ERRCODE = '42501';
  END IF;

  _client := _lead.client_id;
  IF _client IS NULL AND nullif(trim(_lead.email), '') IS NOT NULL THEN
    SELECT c.id INTO _client FROM public.clients c
    WHERE c.user_id = _lead.user_id AND lower(c.email) = lower(trim(_lead.email))
    ORDER BY c.created_at LIMIT 1;
  END IF;
  IF _client IS NULL THEN
    -- The id is made here: returning it would need read access to the new row.
    _client := gen_random_uuid();
    INSERT INTO public.clients (id, user_id, client_name, company_name, email, phone, status)
    VALUES (_client, _lead.user_id, _lead.contact_name, _lead.company_name, _lead.email, _lead.phone,
      CASE WHEN _win THEN 'active' ELSE 'pending-review' END);
  ELSIF _win THEN
    UPDATE public.clients c SET status = 'active' WHERE c.id = _client AND c.status <> 'active';
  END IF;

  _project := _lead.project_id;
  IF _win THEN
    IF _project IS NULL THEN
      SELECT p.project_id INTO _project FROM public.proposals p
      WHERE p.lead_id = _lead.id AND p.project_id IS NOT NULL
      ORDER BY (p.status = 'approved') DESC, p.created_at DESC LIMIT 1;
    END IF;
    IF _project IS NULL THEN
      _project := gen_random_uuid();
      INSERT INTO public.projects (id, user_id, client_id, project_name, project_type, status)
      VALUES (_project, _lead.user_id, _client, coalesce(nullif(trim(_project_name), ''), _lead.title), _lead.project_type, 'planned');

      IF (nullif(trim(_lead.details), '') IS NOT NULL OR _lead.file_url IS NOT NULL)
         AND public.has_permission(auth.uid(), _lead.user_id, 'notes', 'create') THEN
        INSERT INTO public.project_notes (project_id, user_id, content, file_url, file_name, file_type)
        VALUES (_project, _lead.user_id, 'From the enquiry' || coalesce(E'\n\n' || nullif(trim(_lead.details), ''), ''),
          _lead.file_url, _lead.file_name, _lead.file_type);
      END IF;
    END IF;
    UPDATE public.proposals p SET project_id = _project WHERE p.lead_id = _lead.id AND p.project_id IS NULL;
  END IF;

  UPDATE public.leads l SET client_id = _client, project_id = _project,
    stage = CASE WHEN _win THEN 'won' ELSE l.stage END
  WHERE l.id = _lead.id;

  RETURN QUERY SELECT _client, _project;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.convert_lead(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_lead(uuid, boolean, text) TO authenticated;
