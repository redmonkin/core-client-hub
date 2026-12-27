# AMCs

Tracks the hours agreed on each annual maintenance contract, the work done against them, extra work and renewals. An AMC is a normal contract with the type `amc`: `/amcs` lists them, and the hours are on the contract's page.

## How hours are counted

- Each AMC has its own included hours **per contract year**, counted from its start date. A three-year AMC starts again each year.
- Unused hours don't carry over.
- Hours come from tasks on the AMC's project that are completed or billed, by the task's date. "Won't do" and "Non billable" tasks don't count.
- A contract that ends on its anniversary stops the day before; that day belongs to the renewal.
- The renewal forecast appears after 90 days and includes extra work.

The rules are in `src/lib/amc.ts`.

## Extra work

- Each task is **Included** (default) or **Bill extra** (`timesheets.billing`). Extra work doesn't use up included hours.
- "Create invoice" opens an invoice with one line per piece of extra work at the AMC's rate. `create_extra_hours_invoice()` creates the invoice and marks the work as billed in one transaction, so it can't be billed twice. Work whose line is removed stays unbilled.
- Deleting or voiding that invoice makes the work billable again (`release_extra_hours`).

## Access

- `amc_terms` (hours) follows the contracts permission.
- `amc_rates` (extra-hour rate) also needs financial access.
- Choosing Included or Bill extra needs permission to edit tasks.
