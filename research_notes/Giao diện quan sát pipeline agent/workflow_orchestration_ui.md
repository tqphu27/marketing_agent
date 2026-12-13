# Workflow / Job Orchestration UI/UX Patterns for Observing and Controlling Running Pipelines

Scope: concrete screens, views and interactions in Temporal, Airflow, Dagster, Prefect, Inngest, Trigger.dev, n8n, Hatchet that let an operator see the pipeline definition, what is running now, where it is stuck or failing, and act (retry, pause, cancel, replay). Research date: 2026-12-13. All claims are from pages fetched or search results that returned the cited URL.

## Temporal Web UI: list, history, pending activities, actions. How does it show "stuck"?

### Takeaway
Temporal's 2024 redesign groups raw events into "Event Groups" so an operator can read a run's state without the full log. It offers Compact (order only), Timeline (clock time, live) and Full History views. Pending and retrying work shows up in place on the activity, as dashed lines that animate forward, and status is the only thing colour is used for. "Stuck" shows in three ways: the Pending Activities section (attempt count plus last failure), a predefined "Task Failures" saved view (flagged after 5 consecutive workflow-task failures), and a Workers tab that shows an error if no worker is polling.

### Cited Findings
**Workflow list and filtering**
- The main Workflows page "displays a table of all Workflow Executions within the retention period." You can filter by Status, Workflow ID, Workflow Type, start time, end time, and any Default or Custom Search Attribute. Times can be shown as UTC, Local or Relative — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- Saved Views store visibility queries in the browser, private to each user. You can create, apply, temporarily modify, rename, delete and share them, up to 20 per user. Deleted ones "cannot be recovered" — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- **"Task Failures" view:** a predefined Saved View for still-running Workflows with a Workflow Task failure. A Workflow is flagged after 5 consecutive task failures or timeouts (the default), and the flag clears when a task succeeds. This is a ready-made "stuck" bucket — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- You can switch namespace (a tenant-like scope) from the left nav or a switcher at the top right — [Temporal Web UI docs](https://docs.temporal.io/web-ui)

**Single-run detail**
- The History tab has four views: Timeline, All, Compact and JSON. You can download the Event History as JSON and import it into a local dev server UI at `/import/events` — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- Design rationale (Alex Tideman, 23 Apr 2024): "look at any Workflow and grasp its current state without opening the full Event History." Related events, such as activity scheduled, started and completed, are bundled into Event Groups linked by ScheduledEventId, StartedEventId and TimerId. Summaries show only high-value fields — [Temporal blog: Improving the Workflow experience](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Compact view:** a left-to-right sequence of Event Groups showing order only, ignoring clock time. Repeated groups, such as 20 identical activities, collapse into one expandable line with a count — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Timeline view:** adds clock-time durations to show where latency sits. It updates live for running workflows, and child-workflow timelines can be viewed inline without navigating away — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Full History:** a git-tree-style view of every event. Selecting a row highlights its Event Group and fades the others — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Status encoding:** pending events have a dashed connecting line that animates forward. Red means failure, dashed red means retrying, dashed purple means pending, green means completed. "Color is reserved for status." Pending activities appear directly on their activity, not in a separate area — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- Event-type filters let you show only some event types. Relationships (parent, child, next and previous runs) and Metadata (search attributes, memo) moved to their own tabs to keep History focused. The new UI first shipped opt-in through "Labs Mode", and dark mode was added — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Pending Activities** tab: "a summary of recently active and/or pending Activity Executions" — [Temporal Web UI docs](https://docs.temporal.io/web-ui). Per search-result excerpts, each pending activity shows the number of attempts so far and the last failure, the same data as `temporal workflow describe` — [Temporal community/docs search result](https://docs.temporal.io/encyclopedia/detecting-activity-failures). The API has a last-heartbeat-time field ([.NET API PendingActivityInfo](https://dotnet.temporal.io/api/Temporalio.Api.Workflow.V1.PendingActivityInfo.html)), but I could not confirm the UI renders it.
- **Call Stack** tab: shows the result of the built-in `__stack_trace` Query, which runs when you select the tab and needs a running Worker — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- **Queries** tab lists the Queries sent to the workflow and lets you send one (single argument). **Workers** tab lists workers polling the Task Queue and shows an error if none are polling. **Relationships** tab shows a parent/child tree. **Metadata** shows User Metadata (Workflow Summary and Details) — [Temporal Web UI docs](https://docs.temporal.io/web-ui)

**Actions**
- From the UI: Request Cancellation, send a Signal or Update, Reset, Terminate, and "Start Workflow Like This One" (pre-filled, but copies only the first argument). Inputs are a single JSON value, so multi-argument inputs need the CLI — [Temporal Web UI docs](https://docs.temporal.io/web-ui)
- **Schedules** page: a list of schedules. Clicking one shows its frequency, start and end, and recent and upcoming runs — [Temporal Web UI docs](https://docs.temporal.io/web-ui)

### Inferences
- Worth copying for a fixed-DAG "brain" page:
  - Collapse repeated parallel steps into one row with a count.
  - Use a dashed, animated edge for in-flight work and dashed red for retrying.
  - Ship a predefined "stuck" saved view.
  - Add a worker/consumer health indicator ("no one is polling this queue") next to the run.
- "Stuck" is best expressed with several signals together: attempt count, last error, time since last progress, and whether any worker is available. No single state captures it.

### Gaps
- I could not confirm from current docs whether the Web UI shows heartbeat timestamps, heartbeat timeout, or next-retry time in Pending Activities. A Temporal staff forum comment, seen only in search excerpts, admitted this view is "not the most intuitive."
- Batch operations (bulk terminate/cancel/reset) in the UI are not described on the fetched docs page.

## Apache Airflow: Grid, Graph, Gantt, states and colours, clear/mark, Airflow 3 changes

### Takeaway
In Airflow 3.x the UI is a rewritten React UI. Home is now the landing page and shows component health. The Grid view (tasks as rows, runs as columns) remains the main surface for monitoring and taking action. 3.4 adds DAG version diffs. State is encoded by colour plus tooltip, and operators can recolour states with `STATE_COLORS`.

### Cited Findings
- **Home** (default landing page in Airflow 3):
  - health indicators for MetaDatabase, Scheduler, Triggerer and Dag Processor
  - quick links filtered by Dag status
  - Dag and task-instance history with success and failure rates
  - recent asset events
  - [Airflow UI Overview (stable, 3.4.1)](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Dag List:** schedule, next run, latest run status, a bar chart of recent runs, tags, and a pause/resume toggle. You can filter by status, schedule state and tags, and search or sort — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Dag Details** has trigger, reparse and pause/resume actions, and tabs Overview, Grid, Graph, Runs, Tasks, Events, Code, Details and Versions — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Grid View:** tasks are rows and runs are columns. You can filter tasks and choose a run range such as "last 25 runs." Clicking a cell lets you "view logs or mark task instances as successful, failed, or cleared." Hovering shows details. Task duration appears in the Grid sidebar — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Graph View:** task dependencies with per-run task states (for example upstream failed), a switcher between Dag runs, and a duration indicator on nodes — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Dag Run view:** run metadata, plus actions to clear the run, mark it, or add a note. Tabs are Task Instances (with a mini Gantt-style timeline), Events, Code, Details and Graph. **Task Instance view:** Logs, Rendered Templates, XCom, Events, Code, and Details (pool, executor, runtime duration) — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Trigger window** offers "Single Run" and "Backfill" — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Versions tab** (new in 3.4.0): compares two Dag versions and lists each change with its category and impact. Changes that affect execution are marked separately from metadata-only changes. Dag Run and Task Instance views show the Dag version, and the Code tab shows the source as parsed at run time — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Assets:** the Asset List shows producing tasks and consuming Dags. The Asset Graph shows lineage, can trigger asset events manually, and lists recent events — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- Airflow 3 refresh: modern look, dark and light themes, redesigned navigation — [Airflow UI Overview](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **State colours** can be overridden through a `STATE_COLORS` dict in `airflow_local_settings.py`. The docs example uses yellow for up_for_retry, turquoise for up_for_reschedule, orange for upstream_failed, darkorchid for skipped and tan for scheduled. These are example overrides; the docs do not confirm them as defaults — [Airflow 2.1.0 customize state colours](https://airflow.apache.org/docs/apache-airflow/2.1.0/howto/customize-state-colors-ui.html)
- A 2022 issue reported that some states (removed, restarting, shutdown) were missing from the colour map and rendered white as "no status." This is a cautionary example of a taxonomy drifting out of sync with its legend — [apache/airflow issue #26822](https://github-redirect.dependabot.com/apache/airflow/issues/26822)

### Inferences
- The runs × steps Grid matrix suits a fixed DAG well. Each cell is one step in one run, and clicking a cell opens logs plus actions such as clear/retry and mark success/failed. Separating "upstream_failed" (blocked by a parent) from "failed" (this step's own fault) is a key distinction to copy.
- Put a system-health strip (scheduler, workers, queue) on the landing page so operators can tell infrastructure trouble from pipeline trouble.
- Showing DAG and prompt versions per run (as in Airflow 3.4) helps when the pipeline definition changes over time.

### Gaps
- The current 3.x docs page does not mention the Gantt, Landing Times, Task Duration chart, Calendar or SLA-miss views. These existed in Airflow 2.x. Their status in Airflow 3 is unverified here; SLA misses were reportedly reworked in 3.x, but I did not verify this.
- I found no official current default colour legend for Airflow 3.
- I did not fetch AIP-38 (the new UI proposal) for design rationale.

## Dagster: asset graph, run views, health/freshness, sensors, backfills

### Takeaway
Dagster centres the UI on assets (outputs) rather than tasks. Its global lineage graph, asset catalog and asset detail tabs answer "is my output fresh and correct?" Dagster+ rolls materialization, freshness and checks into a single four-level health status (Unknown, Healthy, Warning, Degraded), shown in every list and the graph, with group-by and filter.

### Cited Findings
- **Overview** ("factory floor") gives a high-level look at deployment activity, with tabs for runs, jobs, schedules, sensors, resources and backfills — [Dagster webserver UI docs](https://dagster.io/docs/guides/operate/webserver)
- **Asset catalog** filters by asset key, compute kind, group, code location and tags. Dagster+ Pro adds saved asset selections — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Global asset lineage** shows dependencies between all assets. You can filter by group, materialize from the graph, and open the latest materialization's run — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Asset details** tabs: Overview, Partitions, Events, Checks, Lineage, Automation, and Insights (Dagster+ only) — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Run details:** a Gantt chart showing "how long each asset or op took to execute," plus structured event logs and raw compute logs (stdout and stderr). A Re-execute button reruns with the same config — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Sensors and schedules:** lists show frequency and last tick, or upcoming ticks. Detail pages show tick history and run history and have a "Preview tick result" button — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Backfills** tab covers all code locations, with target, status and run status — [Dagster webserver UI](https://dagster.io/docs/guides/operate/webserver)
- **Asset health statuses** (Dagster+):
  - **Unknown** (dark): no materialization, policy or checks yet
  - **Healthy** (green)
  - **Warning** (amber): failed but an automatic retry is pending, or a freshness or check warning
  - **Degraded** (red): failed with no retry pending, freshness failing, or a check failing or erroring
  - Overall status = most severe of the three components. A pending retry shows Warning, then becomes Healthy or Degraded.
  - [Dagster asset health status](https://dagster.io/docs/guides/observe/asset-health-status)
- Health appears on the Home page, asset catalog, lineage view and saved selections. You can group by health status or filter with `status:DEGRADED`, and alerts fire on health status changes. You can mark an asset healthy manually by reporting a materialization — [Dagster asset health status](https://dagster.io/docs/guides/observe/asset-health-status)
- There is no built-in history of freshness status, and the freshness API is labelled preview — [Dagster search results / freshness docs](https://docs.dagster.io/guides/labs/freshness)
- The 2025 Dagster+ UI update covers a redesigned asset catalog, a new homepage with health and freshness monitoring, customizable dashboards and real-time insights — [Dagster blog: Introducing the new Dagster+ UI](https://dagster.io/blog/introducing-the-new-dagster-plus-ui) (seen in search results, not fetched)

### Inferences
- A "Warning = failed but auto-retry pending" level is a valuable middle state. It keeps transient LLM or API failures from paging anyone while still showing them. Worth copying directly.
- For a content pipeline, an output-centric view ("is today's video, caption or post produced and fresh per brand?") can sit beside the step-centric run view.

### Gaps
- I did not fetch details of the Dagster run timeline (the Overview "Timeline" swimlane of jobs over time) or of Dagster+ Insights. They are not covered on the fetched webserver page.

## Prefect, Inngest, Trigger.dev, n8n, Hatchet: run dashboards, step traces, waits, human-in-the-loop, queue views, replay

### Takeaway
The newer "durable function" tools (Inngest, Trigger.dev) use an OpenTelemetry-style waterfall trace per run. It separates queue delay from execution time, gives each retry attempt its own span, and draws sleep and wait steps as grey bars showing what they wait for and the timeout. Replay and bulk cancel/replay with a preview and a live progress page are standard. Prefect has the richest state taxonomy, including Late, AwaitingConcurrencySlot, Paused for approval, and Crashed (infrastructure) vs Failed (code).

### Cited Findings
**Inngest**
- **Waterfall trace:**
  - a bar per step, with a 0/25/50/75/100% ruler
  - a time-brush to zoom, with a reset button
  - an "Inngest" bar for queue and scheduling time, separate from "Your server" time
  - "A high queue delay points to scheduling or capacity"
  - [Inngest Traces docs](https://www.inngest.com/docs/platform/monitor/traces)
- **Step panel:** Queued at, Started at, Ended at, Delay, Duration and step type. Tabs: Input, Output, Error (opens by default for failed steps), Headers, Metadata — [Inngest Traces](https://www.inngest.com/docs/platform/monitor/traces)
- **Retries:** an "Attempt N" badge, red for a failed attempt and green for a successful retry. Each attempt is its own span, so you can compare them — [Inngest Traces](https://www.inngest.com/docs/platform/monitor/traces)
- **Waits:** grey bars for `step.sleep` ("Sleep until datetime"), `step.waitForEvent` (event name, match expression, timeout, timed-out status, matched event ID), `step.waitForSignal` (signal name, timeout) and `step.invoke` — [Inngest Traces](https://www.inngest.com/docs/platform/monitor/traces)
- **Actions:** Rerun, Cancel (in-progress runs), and Invoke with a custom payload. Rerun from a step is available in step details, and for supported steps you can replace that step's input before rerunning — [Inngest Traces](https://www.inngest.com/docs/platform/monitor/traces)
- The waterfall view was introduced Sept 2024, inspired by OpenTelemetry — [Inngest blog: enhanced observability](https://www.inngest.com/blog/enhanced-observability-traces-and-metrics)
- **Bulk cancellation UI:** pick a time range and one or more function states. A step already executing runs to completion, then the run is marked canceled. It sits alongside the Pause and Replay recovery tools — [Inngest bulk cancellation docs](https://www.inngest.com/docs/platform/manage/bulk-cancellation)
- An SQL "Insights" editor can query runs, steps and traces — [Inngest blog: Insights query runs/steps/traces](https://www.inngest.com/blog/insights-query-runs-steps-traces) (search result only)

**Trigger.dev**
- **Run states:**
  - initial: Pending version, Delayed, Queued, Dequeued
  - executing: Executing, Waiting (paused on triggerAndWait or a wait function)
  - final: Completed, Canceled, Failed, Timed out, Crashed (worker crash such as OOM, not retried by default), System failure, Expired (TTL passed before start)
  - [Trigger.dev Runs docs](https://trigger.dev/docs/runs)
- Replay from the dashboard with the same or a different payload. Idempotency keys dedupe runs, and a failed or expired run releases its key. Runs can be filtered by status, task, date range, version, tag, batch ID and schedule ID (SDK `runs.list()`) — [Trigger.dev Runs docs](https://trigger.dev/docs/runs)
- **Bulk actions** (20 Aug 2025):
  - select runs by checkbox or filters, including an AI filter in plain language ("failed runs from the last hour")
  - a panel with an optional name, Cancel or Replay, and a preview before confirming
  - a live progress page with Abort and "View runs"
  - "Email me when it finishes"
  - [Trigger.dev blog: Bulk actions](https://trigger.dev/blog/bulk-actions)

**Prefect 3**
- **State taxonomy** (name vs type; types drive logic, names are for display):
  - SCHEDULED type: Scheduled, Late (start time passed without moving to Pending, 15 s default), AwaitingRetry, AwaitingConcurrencySlot, Resuming
  - PENDING type: Pending, Submitting, InfrastructurePending
  - RUNNING type: Running, Retrying
  - PAUSED type: Paused (halted until someone manually approves), Suspended (process exited)
  - Cancelling
  - terminal: Cancelled, Completed, Cached, RolledBack, Failed, TimedOut, Crashed (infrastructure failure or OS signal)
  - [Prefect States docs](https://www.prefect.io/docs/v3/concepts/states)
- "Late" typically means no healthy workers, workers polling the wrong pool or queue, or concurrency limits holding the run. These states appear in the UI timeline — [Prefect states.md](https://docs.prefect.io/v3/concepts/states.md); [Prefect infrastructure debugging](https://docs.prefect.io/resources/infrastructure-debugging.md)
- The flow run graph was rebuilt with a dependency layout and shows state changes and artifacts in context (2.x release notes) — [pyup Prefect changelog](https://pyup.io/packages/pypi/prefect/changelog?page=7)

**n8n**
- The workflow's Executions tab lists past runs. Failed executions show "Debug in editor" and successful ones show "Copy to editor." n8n copies the execution data into the current workflow, pinned to the first node, so you can edit and re-run against real data — [n8n Debug executions docs](https://docs.n8n.io/workflows/executions/debug/)

**Hatchet**
- The dashboard is a real-time view of task runs, workflow runs, active workers and queue metrics. You can filter, inspect, cancel and replay runs. The Metrics page shows tenant-wide queue and task throughput, and the SDK exposes queue depth per queue and task counts by status (24 h default) — [Hatchet dashboard (Mintlify mirror of docs)](https://www.mintlify.com/hatchet-dev/hatchet/observability/dashboard)
- The run event log is read chronologically to find FAILED or CANCELLED events, whose message names the cancellation source. A `hatchet tui` terminal view has workflow, time-range and status filters with live status counts. Dashboard run counts read from aggregate tables instead of scanning the runs table — [Hatchet debug-run guide](https://docs.hatchet.run/llms/agent-instructions/debug-run.md); [Hatchet platform changelog](https://docs.hatchet.run/reference/changelog/platform)

### Inferences
- For an LLM content pipeline, the Inngest-style waterfall is the closest fit. It shows queue delay separately from execution time, each attempt as a span, and waits for human approval or callbacks as grey bars labelled with what they wait for and the timeout.
- "Rerun from this step with edited input" (Inngest) and "debug with this run's data" (n8n) are high-value controls for fixing one bad generation without rerunning the whole pipeline.
- Bulk actions should always show a preview of affected runs and a progress page that can be aborted (Trigger.dev).
- Precomputed per-state counters (Hatchet's aggregate tables) keep a dashboard fast as run volume grows.

### Gaps
- I did not fetch Windmill docs. Prefect 3's dashboard layout (timeline, work pool and queue pages) is not officially documented in what I found. Hatchet's web dashboard is not confirmed to have a DAG graph view (only a VS Code "Show Hatchet DAG" action). Trigger.dev's trace view and waitpoint UI were not covered on the fetched page.

## Common conventions: state taxonomy and colour, filtering, saved views, aggregate-to-run linking, design-time vs run-time

### Takeaway
The tools converge on the same patterns:
- a small set of state types with finer display names
- colour reserved for status: green done, red failed, amber or yellow retrying/warning, purple or grey pending/waiting
- a list view with status, time and key filters plus saved views
- click-through from an aggregate cell or row to a single run's trace
- a separate design-time view (graph or code, with versions) from the run-time view (grid, timeline, trace)

### Cited Findings
- **Two-level state:** Prefect separates type (drives logic) from name (display) — [Prefect States](https://www.prefect.io/docs/v3/concepts/states). Dagster rolls component statuses up into one "most severe wins" status — [Dagster asset health](https://dagster.io/docs/guides/observe/asset-health-status). Airflow groups FAILED and UPSTREAM_FAILED as failed states — [Airflow state source](https://apache.googlesource.com/airflow/+/f3aa33aa13a60f6dc750f3757af9cb9ea478e949/airflow/utils/state.py)
- **Infrastructure vs code failure** is a distinct state in several tools: Prefect Crashed vs Failed ([Prefect](https://www.prefect.io/docs/v3/concepts/states)) and Trigger.dev Crashed and System failure vs Failed ([Trigger.dev](https://trigger.dev/docs/runs))
- **"Waiting on capacity" vs "waiting on time" vs "waiting on human":** Prefect has AwaitingConcurrencySlot, Late and Paused. Trigger.dev has Queued, Delayed and Waiting. Inngest shows sleep, waitForEvent and waitForSignal bars — [Prefect](https://www.prefect.io/docs/v3/concepts/states); [Trigger.dev](https://trigger.dev/docs/runs); [Inngest](https://www.inngest.com/docs/platform/monitor/traces)
- **Colour reserved for status:**
  - Temporal: green, red, dashed red, dashed purple — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
  - Dagster: green, amber, red, dark — [Dagster](https://dagster.io/docs/guides/observe/asset-health-status)
  - Inngest: red or green attempt badges, grey wait bars — [Inngest](https://www.inngest.com/docs/platform/monitor/traces)
  - Airflow: colour plus tooltip, configurable — [Airflow](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)
- **Saved views:**
  - Temporal: up to 20 per user, shareable, plus a predefined Task Failures view — [Temporal](https://docs.temporal.io/web-ui)
  - Dagster+: saved asset selections with group-by health — [Dagster](https://dagster.io/docs/guides/operate/webserver)
- **Scoping by tenant:** Temporal namespaces ([Temporal](https://docs.temporal.io/web-ui)); Hatchet tenant-wide metrics ([Hatchet](https://www.mintlify.com/hatchet-dev/hatchet/observability/dashboard)); filtering by tag, idempotency key or batch ID in Trigger.dev ([Trigger.dev](https://trigger.dev/docs/runs)); Temporal custom Search Attributes ([Temporal](https://docs.temporal.io/web-ui))
- **Linking from aggregate to a single run:** Airflow Dag List recent-runs bar chart → Grid cell → Task Instance logs ([Airflow](https://airflow.apache.org/docs/apache-airflow/stable/ui.html)); Dagster lineage node → latest materialization run ([Dagster](https://dagster.io/docs/guides/operate/webserver))
- **Design-time vs run-time:** Airflow has Graph, Code and Versions (definition) next to Grid and Runs (execution), and stamps each run with its Dag version — [Airflow](https://airflow.apache.org/docs/apache-airflow/stable/ui.html). Temporal moved Relationships and Metadata out of History to keep the run-time view focused — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration)
- **Liveness:** Temporal timelines update live for running workflows — [Temporal blog](https://temporal.io/blog/the-dark-magic-of-workflow-exploration). Airflow Home shows scheduler and triggerer health, and Temporal's Workers tab flags when nobody is polling — [Airflow](https://airflow.apache.org/docs/apache-airflow/stable/ui.html); [Temporal](https://docs.temporal.io/web-ui)

### Inferences
Suggested blueprint for a fixed-DAG content-generation "brain" page, synthesised from the patterns above:
1. Top strip: worker, queue and provider health, plus counts per state: running, waiting-human, retrying, failed, stuck.
2. A static DAG graph of the pipeline definition (design-time). Each node is overlaid with live counts per state, and the in-flight edge is dashed.
3. A runs × steps grid matrix (Airflow-style), filterable by brand, tenant, date and status, with saved views including a predefined "Stuck" view. Stuck = attempts ≥ N, or no progress for longer than T, or no worker available.
4. A single-run drawer with an Inngest-style waterfall:
   - queue delay vs execution
   - one span per attempt
   - wait-for-approval steps as grey bars with timeout
   - step input, output and error tabs
5. Controls at three levels:
   - step: retry, rerun with edited input, mark success/skip
   - run: cancel, pause, replay
   - bulk: cancel or replay by filter, with preview, a progress page and abort
6. A Dagster-style middle "Warning" state for failures with an auto-retry still pending. Keep infrastructure/provider failure separate from content/code failure.

### Gaps
- I found no vendor writeup quantifying the effectiveness of these patterns, such as usability-study data. The rationale is mostly qualitative (Temporal 2024 blog). I did not fetch Airflow AIP-38 or Dagster's UI design blog for rationale. Windmill was not researched.
