# Leads

Enquiries tracked from first contact to won or lost, before they become clients.

- **Stages**: New (10%), Contacted (20%), Discovery (40%), Proposal sent (60%), Negotiation (80%), then Won or Lost. The percentages weight the "likely" total and live in `src/lib/leads.ts`.
- **Where leads come from**: added by hand, or the public portfolio form (`portfolio-onboard`), which creates a lead instead of a client and project. The owner gets an in-app notification.
- **Next step**: every open lead has one, with a date. "Needs you" lists leads with no next step or one that is due.
- **Proposals**: "Write proposal" first makes sure there is a client record (`pending-review`), because a proposal needs one, then links the proposal through `proposals.lead_id`. Sending it moves the lead to Proposal sent and sets a follow-up two days later; the client's answer sets the next step (`sync_lead_from_proposal`).
- **Won**: `convert_lead()` creates or finds the client (matched by email), creates the project, copies the enquiry into a project note and marks the lead as won, all or nothing. It runs with the caller's own permissions.

## Access

- `leads` permission module. When it was introduced, existing members got read access, and create, edit and delete to match their proposals permission.
- The value is in `lead_amounts`, a separate table, so row-level security can hide it from members without financial access.
- `lead_activities` is a log: entries can be added and deleted but not edited, and `stage` entries are only written by a trigger.
- Files sent with an enquiry are in `project-attachments` under `<owner>/portfolio-leads/<lead>/`.
