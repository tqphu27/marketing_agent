# Operational metrics, alerting design and dashboard UX for monitoring a job pipeline and its risks

Context for adaptation: a multi-tenant SaaS that generates F&B marketing content with LLMs. It runs a pg-boss 10.3.3 job queue on Postgres (version pinned in `apps/api/package.json`), has human approval gates where the owner approves or answers within deadlines, and charges credits exactly once per completed bundle.

## Q1. Metric frameworks (golden signals, RED, USE, SLI/SLO, error budgets, burn rate) and how they apply to queues and batch pipelines

### Takeaway
Use RED / golden signals for the pipeline as a "service". Treat the queue as the saturation signal: depth plus age of the oldest job. Freshness or end-to-end delay is the headline SLI for offline processing. Alert on SLO burn rate across multiple windows, not on raw thresholds. Low-volume tenants need aggregation or longer windows, because one failure can blow the budget.

### Cited Findings
- **Four golden signals.** Latency, traffic, errors and saturation. Latency of successful and failed requests should be tracked separately ("a slow error is even worse than a fast error"). Errors include explicit failures, implicit ones (wrong content returned with success) and failures by policy (slower than a set limit). Saturation should focus on the most constrained resource, and systems often degrade before 100% utilization. — [Google SRE book, Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/)
- **Implicit errors map to LLM output problems.** "Wrong content with a 200" is the SRE category for LLM output that passes technically but fails quality or policy checks. Count it as an error SLI, not just a crash. — [SRE book](https://sre.google/sre-book/monitoring-distributed-systems/)
- **USE vs RED.** USE (Utilization, Saturation, Errors) suits resources such as CPU and memory and reports causes. RED (Rate, Errors, Duration) suits services, reflects user experience and fits alerting and SLAs. Golden signals are RED plus saturation. "Alert on symptoms rather than causes, so build alerting on RED dashboards." — [Grafana dashboard best practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/)
- **Offline processing.** "The key metric is how long data takes to move through the system". Page when that delay is high enough to affect users. — [Prometheus alerting practices](https://prometheus.io/docs/practices/alerting/)
- **Batch jobs.** Page if a job hasn't succeeded recently enough to cause user-visible problems. The threshold should allow "enough time for 2 full runs of the batch job" (example: a job running every 4h that takes 1h gets a 10h threshold). If one failed run is unacceptable, run the job more often. A single failure shouldn't need a human. — [Prometheus alerting practices](https://prometheus.io/docs/practices/alerting/)
- **Queue-age metric semantics (SQS as reference design).** `ApproximateAgeOfOldestMessage` is the age of the oldest unprocessed message. Poison-pill messages (received repeatedly, never deleted) are excluded until processed. When a message moves to a DLQ the age resets, so DLQ age reflects time of move, not original send. `ApproximateNumberOfMessagesVisible` is the backlog. `NotVisible` is in-flight and useful for spotting stuck consumers. AWS advises evaluating multiple consecutive datapoints rather than alarming on a single non-zero value. — [AWS SQS CloudWatch metrics](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html)
- **Multi-tenant fairness metrics.** SQS fair queues add "noisy group" counts and "InQuietGroups" variants of backlog and oldest-age. Comparing quiet-group metrics with queue-level metrics shows whether one tenant's surge is hurting the others. Top-N contributor analysis avoids high-cardinality per-tenant metrics. — [AWS SQS CloudWatch metrics](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-available-cloudwatch-metrics.html)
- **Burn rate.** "Burn rate is how fast, relative to the SLO, the service consumes the error budget." At a 99.9% / 30-day SLO, a burn rate of 1 uses exactly the budget, and a burn rate of 1000 exhausts it in 43 minutes. — [SRE workbook, Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/)
- **Recommended multiwindow, multi-burn-rate table (99.9% SLO).** Fire only when both the long and the short window exceed the threshold. The short window is about 1/12 of the long one, which improves reset time. — [SRE workbook](https://sre.google/workbook/alerting-on-slos/)

  | Severity | Long window | Short window | Burn rate | Budget consumed |
  |---|---|---|---|---|
  | Page | 1h | 5m | 14.4 | 2% |
  | Page | 6h | 30m | 6 | 5% |
  | Ticket | 3d | 6h | 1 | 10% |

- **Alert quality criteria.** Judge alerts on precision, recall, detection time and reset time. — [SRE workbook](https://sre.google/workbook/alerting-on-slos/)
- **Low-traffic caveat.** At 10 req/h, a single failure is a 1000x burn and consumes 13.9% of a 30-day budget. Remedies: synthetic traffic, grouping services together, client retries with backoff and jitter, or a lower SLO or longer window. — [SRE workbook](https://sre.google/workbook/alerting-on-slos/)

### Inferences
- **Candidate SLIs for this pipeline:**
  - (a) Bundle freshness: % of bundles delivered for owner review within X hours of request. This is the offline "data delay" signal.
  - (b) Bundle success rate: completed / (completed + failed + cancelled-by-system).
  - (c) Quality-pass rate: implicit errors such as failed brand/safety checks or regenerated outputs.
  - (d) Per-step latency p50/p95 for LLM calls, with error latency tracked separately.
- **Queue saturation per pg-boss queue:** count of `created`+`retry`, age of oldest `created`/`retry` job (now() − start_after or created_on), count of `active`, and active jobs older than expected duration (stuck).
- **Retry rate:** jobs with retry_count > 0 / total. This is a leading cause signal for tickets, not pages.
- **Small SaaS volumes:** most tenants are low-traffic, so SLO alerting should be computed platform-wide (aggregate). Per-tenant views go in dashboards or tickets, not pages, consistent with the low-traffic guidance.

### Gaps
- No authoritative source found giving standard numeric thresholds for queue age or depth. These must be derived from the pipeline's own expected step durations.

## Q2. Alerting design: symptom vs cause, actionability, fatigue, severity, runbooks, grouping and dedup, alerts-as-incidents, anomaly vs static thresholds

### Takeaway
Page only on urgent, user-visible symptoms. Route cause-level and early-warning signals to tickets or a recorded feed. Every alert carries a runbook or dashboard link. Debounce with pending periods and `keep_firing_for`. Group by owner or service. Review alerts regularly and delete ones that never drive action.

### Cited Findings
- **Paging rules.** "Every page should be actionable", "Every page response should require intelligence", and pages should be about novel problems. Robotic responses shouldn't be pages. — [SRE book](https://sre.google/sre-book/monitoring-distributed-systems/)
- **Simplicity.** Keep the rules that catch real incidents simple and predictable. Remove rarely-used alert config and signals that no dashboard or alert uses. — [SRE book](https://sre.google/sre-book/monitoring-distributed-systems/)
- **Black-box monitoring for paging.** It only alerts when a problem is ongoing and causing real symptoms. White-box monitoring catches imminent problems and failures masked by retries. — [SRE book](https://sre.google/sre-book/monitoring-distributed-systems/)
- **Three urgency levels.** Record (logged, no interruption), notify (email, chat or ticket) and page. Before alerting, ask three questions: is it real, does it need attention, is it urgent? "Alert liberally; page judiciously." Exception: early-warning resource signals such as disk filling up deserve alerts because they cause hard stops. — [Datadog Monitoring 101: Alerting](https://www.datadoghq.com/blog/monitoring-101-alerting/)
- **Prometheus guidance.** Use as few alerts as possible. Alert as high in the stack as possible and page on latency at only one point. Page on non-user-visible failures only if they are severe, for example "significant financial loss". Give low-traffic request types their own alerts so they aren't hidden. Alerts should "link to relevant consoles". Allow slack for blips. — [Prometheus alerting practices](https://prometheus.io/docs/practices/alerting/)
- **Metamonitoring.** Alert on the monitoring pipeline itself, preferably with an end-to-end blackbox test of the alert path (for example source → rule engine → notifier → email) rather than one alert per component. — [Prometheus alerting practices](https://prometheus.io/docs/practices/alerting/)
- **Grafana alerting best practices:**
  - Page on latency, errors and availability, with infrastructure signals on lower-severity channels.
  - Remove alerts that don't lead to action, and move informational data to dashboards.
  - Use pending periods, and use `keep_firing_for` to avoid flapping.
  - Group by service or owner so a cascade appears as one issue, with a routing tree of notification policies.
  - Annotations should say why the alert exists and how to investigate, linking dashboards and runbooks.
  - Escalate as confidence grows: sustained or correlated signals lead to opening an incident.
  - Review alerts regularly, and after incidents assess which alerts helped vs. added noise.
  - "Favor fewer high-quality, actionable alerts over a large number of low-value ones."
  
  — [Grafana alerting best practices](https://grafana.com/docs/grafana/v12.4/alerting/guides/best-practices/)
- **Severity routing.** Classify alerts by severity: a slow error-rate rise files a ticket, a total outage pages. Use suppression, for example one global error-rate alert instead of one per node. Prefer metric-based over log-based alerts. Put links to dashboards and copy-pasteable diagnostic commands in alert notifications. — [SRE workbook, Monitoring](https://sre.google/workbook/monitoring/)
- **Test alerting logic.** Test at three tiers: metrics are emitted, rules evaluate correctly, and alerts route correctly. Alert rules "may not fire for months or years", so synthetic tests matter. Keep monitoring config in version control. — [SRE workbook, Monitoring](https://sre.google/workbook/monitoring/)
- **Prometheus/Alertmanager conventions (secondary sources):**
  - The `for` clause is a debounce from pending to firing.
  - `runbook_url`, `summary` and `description` go in annotations.
  - Alertmanager groups by `group_by`, dedups and inhibits, and routes via a first-match tree.
  - Inhibition with equal labels scopes downstream suppression.
  - Silenced groups accumulate and must be reviewed.
  
  — [Grafana Prometheus Alerting app best practices](https://grafana.com/docs/plugins/grafana-prometheusalerting-app/latest/guides/best-practices/); [OneUptime blog](https://oneuptime.com/blog/post/2025-12-05-prometheus-alert-rules/view) (secondary)
- **Andon "fixed-position stop" analogy.** An operator signal doesn't stop the line immediately. The team tries to fix the problem within the cycle, and the line stops at a predetermined position only if it is still unresolved. This mirrors pending-period / escalate-if-unresolved alert semantics. — [Lean Enterprise Institute, Andon](https://www.lean.org/lexicon-terms/andon/)

### Inferences
- **"Alerts as open incidents" list UX:** each row is an alert group (dedup key = rule + tenant/queue + bundle), with:
  - state: firing / acknowledged / resolved
  - first-seen and last-seen times, duration
  - severity: page / ticket / record
  - owner
  - runbook link and a deep link to the filtered drill-down
  
  Resolved alerts drop off but stay in history. This follows Grafana's grouping, annotation and escalation guidance.
- **Suggested severity mapping:**
  - **Page.** Burn-rate SLO alerts on bundle freshness or success; billing integrity violations, which count as "significant financial loss" per Prometheus; pipeline-wide stall (oldest queued job age > 2× expected step duration with zero completions in a window).
  - **Ticket.** Retry rate up; a single tenant's jobs failing repeatedly; DLQ non-empty; approval deadlines nearing breach at scale.
  - **Record.** Individual job failures that auto-retried successfully.
- **Static thresholds vs anomaly detection:** the sources prefer simple, predictable rules. Use static thresholds derived from SLOs and expected durations first. Treat anomaly detection as a later, dashboard-level aid.

### Gaps
- PagerDuty's alert-fatigue article URL returned 404, so no PagerDuty statistics were captured.
- Rob Ewaschuk's "My Philosophy on Alerting" (Google Doc) could not be fetched.
- No primary source was retrieved comparing anomaly detection with static thresholds. The preference for simple rules is inferred from the SRE book and Prometheus guidance.

## Q3. Dashboard design: Few, Grafana hierarchy and drill-down, andon and visual management, glanceability, colour for exceptions, change annotations

### Takeaway
A monitoring dashboard is a single-screen, at-a-glance display of exceptions. Put the top-level SLI/status on the landing view, go from general to specific with drill-downs and template variables, use red only to flag abnormality (andon), and overlay change events (deploys, prompt or knowledge publishes) on time-series.

### Cited Findings
- **Few's definition.** A dashboard is information "consolidated and arranged on a single screen so the information can be monitored at a glance" (from his 2004 "Dashboard Confusion" article, as quoted by [InformationWeek](https://www.informationweek.com/government/dashboard-confusion-2)). The single-screen limit is tied to short-term memory capacity. — [UXmatters review of Information Dashboard Design](https://www.uxmatters.com/mt/archives/2007/04/book-review-information-dashboard-design.php)
- **Few's 13 mistakes (partial list).** The first is exceeding the boundaries of a single screen (fragmenting or requiring scrolling). Others include inadequate context for data, excessive detail or precision, and a deficient choice of measure. — [UXmatters review](https://www.uxmatters.com/mt/archives/2007/04/book-review-information-dashboard-design.php)
- **Monitoring vs analysis.** Few distinguishes monitoring dashboards from "faceted analytical displays" used for analysis. — [Data School summary](https://thedataschool.co.uk/dan-watt/dashboard-design-dashboard) (secondary)
- **Grafana dashboard practices:**
  - Use hierarchical dashboards that drill down to the next level, with one row per service ordered by data flow.
  - Split dashboards when magnitudes differ so aggregates don't hide detail.
  - Use template variables instead of per-node copies.
  - Tell a story: define the goal, go general to specific, and show only what answers the question, for example only the servers in trouble.
  - Reduce cognitive load with text panels and descriptions, and avoid stacked graphs.
  - Maturity model levels are low, medium (methodical) and high (optimized: reviewed, usage-tracked, generated as code).
  
  — [Grafana dashboard best practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/)
- **Grafana annotations.** Annotations mark events as vertical lines or regions on time-series panels. They can be created via the HTTP API (for example by a deploy pipeline) or pulled by annotation queries from any data source, filtered by tags, which can use template variables. — [Grafana annotations docs](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/annotate-visualizations/)
- **Version monitoring and dashboard placement.** Monitor binary version, feature flags and the version of dynamically pushed config, or the last-build timestamp if unversioned. Surface production changes on dashboards linked from alerts. Put SLI metrics on the landing page. Display the same data types consistently. Support drill-down by dimensions. Build different dashboards for different audiences (management vs SRE). — [SRE workbook, Monitoring](https://sre.google/workbook/monitoring/)
- **Andon.** Andon is a visual management tool showing status at a glance and signalling abnormality as it occurs. It is typically an overhead board with one cell per workstation that lights up on problem detection and calls the team leader. Red means problem and green means normal. Andon also compares planned vs actual output. It is linked to jidoka: fix problems at the source and don't pass defects on. — [Lean Enterprise Institute, Andon](https://www.lean.org/lexicon-terms/andon/)

### Inferences
- **Suggested layout for an admin pipeline observability view:**
  1. **Top strip (5-second read).** A few big numbers or status tiles: bundle freshness SLI vs SLO, error budget remaining, open alerts count, credits integrity status. Each is neutral or grey when OK and coloured only on breach.
  2. **Andon-style grid.** Rows = pipeline stages (pg-boss queues / agent steps), columns = queued / active / stuck / failed / oldest age. A cell turns red only when abnormal and links to filtered job lists.
  3. **Time-series** of throughput, failure and retry rate, and p95 duration, with annotations for deploys and knowledge/prompt version publishes.
  4. **Human-gate panel:** aging buckets of bundles waiting on the owner.
  5. **Drill-down:** tenant → bundle → job timeline.
- **Planned vs actual.** The andon practice of comparing planned and actual output maps to "bundles due today vs delivered".

### Gaps
- The full text of Few's 13 mistakes and his "colour sparingly / only for exceptions" guidance was not retrieved. The PDF ([perceptualedge.com Common Pitfalls](https://www.perceptualedge.com/articles/Whitepapers/Common_Pitfalls.pdf)) could not be parsed in this environment. The "colour only for exceptions" principle is supported here only via andon's red/green abnormality signalling, not via a direct Few quote.
- No status-page-specific source (for example Atlassian Statuspage) was fetched.

## Q4. Business and financial integrity monitors for billing (double charges, reconciliation, charge without deliverable, ledger invariants)

### Takeaway
Enforce "charged exactly once" with database constraints (unique idempotency key per bundle), then back it with continuous reconciliation queries whose expected result is zero rows. Stripe's model is an append-only double-entry ledger in which clearing accounts must net to zero, plus completeness and timeliness checks. Any non-zero result is an alert.

### Cited Findings
- **Stripe Ledger model:**
  - Double-entry bookkeeping guarantees that "all money in a system is fully accounted for by balancing credits and debits".
  - The ledger is append-only and immutable: past transactions cannot be deleted or modified.
  - Clearing accounts should be empty at steady state, and a non-zero clearing balance indicates an unresolved flow. A simple query ("Find the clearing Accounts with nonzero balance") surfaces issues across billions of transactions.
  
  — [Stripe Ledger blog](https://stripe.dev/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)
- **Completeness and timeliness:**
  - Cross-system checks confirm that every producer database ID has a matching ledger event.
  - Per-account-type statistical models predict arrival times, and absent events are treated as possibly missing.
  - Timeliness is measured against a hard threshold, with a target of 99.999%.
  - 99.99% of dollar volume is ingested and verified within 4 days.
  - Each flow is scored on clearing, timeliness and completeness, rolled up into one DQ score.
  
  — [Stripe Ledger blog](https://stripe.dev/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)
- **Stripe's remediation and alerting:** alerting is hierarchical, with issues attributed to owners who can reassign them. Fixes are applied by revert-and-reprocess, never by direct mutation, with a two-phase review that includes a DQ-impact report. — [Stripe Ledger blog](https://stripe.dev/blog/ledger-stripe-system-for-tracking-and-validating-money-movement)
- **Practitioner guidance (secondary):**
  - Make idempotency keys per operation attempt, store the response, and fail on key reuse with a different payload.
  - Enforce uniqueness such as (ledger_id, idempotency_key) in the database, because app-level checks get bypassed by backfills and admin scripts.
  - Reconciliation is the backstop for crash-after-charge-before-record gaps.
  - Replace "exactly once" with bounded claims enforced by identity + DB constraints + reconciliation.
  
  — [dev.to: Billing that won't break](https://dev.to/kanaria007/billing-that-wont-break-deterministic-design-to-kill-double-charges-api-contract-db-boundary-33ll); [dev.to: Exactly-once is a lie](https://dev.to/solvian97/exactly-once-is-a-lie-managing-financial-invariants-under-concurrency-5bdl); [dev.to: Payment ledger design](https://dev.to/gabrielanhaia/design-a-payment-ledger-idempotent-audit-compliant-reconciles-to-the-cent-59p7)
- **Paging on financial loss.** Non-user-visible failures merit paging when severe, for example "significant financial loss". — [Prometheus alerting practices](https://prometheus.io/docs/practices/alerting/)

### Inferences (reconciliation rules to run as scheduled pg-boss jobs; expected result = 0 rows)
1. **Double charge:** `SELECT bundle_id FROM credit_ledger WHERE type='charge' GROUP BY bundle_id HAVING count(*) > 1`. Prevent it with a UNIQUE (bundle_id, type='charge') partial index. Page if the monitor ever finds rows.
2. **Charge without deliverable:** a charge exists but the bundle state ≠ completed/delivered, or deliverable assets are missing. Allow a grace window to cover in-flight transactions.
3. **Deliverable without charge:** the bundle is completed and older than N minutes with no charge. This is revenue leakage. File a ticket.
4. **Balance invariant:** for each tenant, `balance_cached = sum(ledger entries)`. A refund must reference an original charge, and refunds per charge must be ≤ the charge amount.
5. **Negative balance or overdraft** where policy forbids it.
6. **Clearing/hold accounts.** If credits are reserved at bundle start, holds older than the maximum pipeline duration plus approval deadline must be zero (released or captured). This is a direct analogue of Stripe's clearing-account check.
7. **Display.** Show a "Billing integrity" tile that is green only when all checks returned 0 at their last run, the last run is recent (staleness itself is a failure), and a click opens the offending rows.

### Gaps
- No Stripe or other primary source specifically on duplicate-charge detection monitors. Stripe's ledger post does not describe duplicate detection, so the double-charge query above is an inference.

## Q5. Human-in-the-loop SLA monitoring (waiting-on-customer states, aging, reminders, escalation)

### Takeaway
Model "waiting on owner" as a distinct state whose clock is separate from the system's SLO clock. Support-desk practice pauses the vendor SLA while pending on the customer. Drive reminders and escalation from "time since entered pending" with idempotent markers so each reminder fires once.

### Cited Findings
- **Zendesk pause rules.** In Zendesk SLAs, requester wait time pauses on Pending, agent work time pauses on Pending and On-hold, and "Pausable update" pauses on Pending and resumes when status returns to Open or On-hold with a comment. — [Zendesk: Can I pause the SLA timer](https://support.zendesk.com/hc/en-us/articles/4408825745690-Can-I-pause-the-SLA-timer-or-reset-it-under-certain-conditions)
- **Zendesk workaround for statuses that don't pause.** Add a fallback SLA, or an automation that notifies the agent or reopens the ticket after time elapses. — [Zendesk community: Functionality to pause an SLA](https://support.zendesk.com/hc/en-us/community/posts/4409217581338-Functionality-to-pause-an-SLA)
- **Reminder automation pattern (vendor blog, unofficial).** The rule is: Status is Pending AND hours since pending > 24 AND tags contain none of `pending_reminder_1`. The rule then adds the tag so it doesn't repeat. A customer reply reopens the ticket and removes the tag, resetting the cycle. — [eesel.ai: Zendesk remind pending after 24h](https://www.eesel.ai/blog/en/zendesk-automation-remind-pending-after-24-hours.md)

### Inferences
- **Clocks.** Track `awaiting_owner_since` and `owner_deadline_at` per bundle or question. Exclude waiting time from the system freshness SLI (pause semantics) and report it as a separate "owner response time" metric.
- **Escalation ladder** (each step idempotent via a sent-marker column or table, mirroring the tag pattern):
  - T+X h: in-app reminder
  - T+Y h: email/Zalo
  - deadline −Z h: final notice
  - deadline passed: apply the policy (auto-expire, auto-approve if allowed, or cancel and release the credit hold), and record an admin ticket
- **Dashboard.** Show aging buckets (<4h, 4–24h, 1–3d, overdue) and counts per tenant. Show reminders sent vs responses after reminder, which measures reminder effectiveness. Show expired-by-deadline counts. Only "overdue with no policy action applied" should be red. That case is the integrity failure: the system failed to act, not the owner.
- **pg-boss scheduling.** Reminders can be delayed pg-boss jobs (`startAfter`) with a `singletonKey` per bundle+step so duplicates are suppressed. A periodic sweeper reconciles state in case delayed jobs were lost. This follows the reconciliation-as-backstop principle from Q4.

### Gaps
- No academic or primary source found on HITL approval-SLA metrics specific to AI pipelines. The guidance is adapted from support-desk SLA practice.

## Q6. Change management signals: annotating releases (knowledge or prompt version publishes), before/after comparison, canary

### Takeaway
Treat each knowledge or prompt version publish like a config push. Record its version on every job and bundle, annotate time-series with publish events, and prefer concurrent canary-vs-control comparison over before/after. A majority of Google incidents were triggered by binary or config pushes.

### Cited Findings
- **What a canary is.** A canary is "a partial and time-limited deployment of a change in a service and its evaluation". Canary and control must be compared separately: in the example, a 20% error rate on a 5% canary shows as only about 1% overall. — [SRE workbook, Canarying releases](https://sre.google/workbook/canarying-releases/)
- **Canary metrics.** Use a dozen or fewer metrics, ranked by how well they indicate user-perceivable problems, starting with SLIs. Metrics must be attributable to the change. Overly strict criteria produce false positives and overly loose ones pass bad canaries. Metric windows should be no longer than the canary. Run one canary at a time. — [SRE workbook](https://sre.google/workbook/canarying-releases/)
- **Before/after pitfalls.** Time is itself a major source of metric change (day-of-week, seasonality), so attributing degradation to the release is hard. The control can also degrade for unrelated reasons. — [SRE workbook](https://sre.google/workbook/canarying-releases/)
- **Pushes cause most incidents.** Google's postmortem analysis found a majority of incidents were triggered by binary or config pushes. Canarying limits error-budget consumption in proportion to exposure, and feature flags allow disabling without redeploying. — [SRE workbook](https://sre.google/workbook/canarying-releases/)
- **Track versions of pushed config.** Monitor the versions of dynamically pushed config and surface changes on dashboards linked from alerts. — [SRE workbook, Monitoring](https://sre.google/workbook/monitoring/)
- **Annotations API.** Annotations can be pushed via API and filtered by tags. — [Grafana annotations](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/annotate-visualizations/)

### Inferences
- **Stamp versions on jobs.** Put `knowledge_version_id` and `prompt_version_id` into each pg-boss job's `data` and persist them on the bundle. Then quality metrics can be grouped by version: approval rate on first review, regenerate/revision requests, owner-rejected rate, LLM error and refusal rate, token cost per bundle, latency.
- **Canary a new knowledge layer** by routing a fraction of tenants or bundles to the new version. Compare against concurrent control bundles on the same day, not against last week.
- **Annotate.** Draw a vertical marker on every time-series at each publish. Clicking the marker shows the version diff and the per-version metric comparison. Include an "auto-rollback / pin previous version" action for a bad publish.
- **Low volume.** Human-approval outcomes are low-volume and lagging (approval within deadline), so canary windows must cover at least one full approval cycle. Per the SRE guidance, the metric window must not exceed the canary window.

### Gaps
- No source found on statistical significance thresholds for low-volume LLM-quality canaries.

## Q7. pg-boss specifics (state tables, columns, monitoring options, archive) — verified against installed pg-boss 10.3.3 source

### Takeaway
In pg-boss 10.x, live jobs are in `pgboss.job`, which is partitioned by queue name. Completed and failed jobs are moved to `pgboss.archive` after `archiveCompletedAfterSeconds` (default 12h) and then deleted from the archive after `deleteAfter` (default 7 days). Failure and throughput metrics must therefore query `job UNION ALL archive`, or better, be captured into the app's own tables. Built-in monitoring is the `monitor-states` event (counts by queue × state) and `getQueueSize`. Newer pg-boss (v12) adds `getQueueStats`, `warningQueueSize`, heartbeats and dead-letter redrive.

### Cited Findings
- **States and job table (installed source).** The local source file is `/Users/phutq/saas-networking/node_modules/pg-boss/src/plans.js`; upstream repo: [pg-boss GitHub](https://github.com/timgit/pg-boss).
  - Job states are `created`, `retry`, `active`, `completed`, `cancelled`, `failed`. These are a Postgres enum, so ordering comparisons such as `state < 'active'` are used.
  - `pgboss.job` columns: `id uuid, name, priority, data jsonb, state, retry_limit (default 2), retry_count, retry_delay, retry_backoff, start_after, started_on, singleton_key, singleton_on, expire_in (default 15 minutes), created_on, completed_on, keep_until (default now()+14 days), output jsonb, dead_letter, policy`. The table is `PARTITION BY LIST (name)`.
- **Other tables:**
  - `pgboss.queue` (`name, policy, retry_limit, retry_delay, retry_backoff, expire_seconds, retention_minutes, dead_letter, partition_name, created_on, updated_on`)
  - `pgboss.schedule` (cron)
  - `pgboss.version` (has `maintained_on`, `cron_on`, `monitored_on` timestamps, useful for metamonitoring maintenance liveness)
  - `pgboss.archive` (LIKE job, plus `archived_on`)
  
  — installed source `node_modules/pg-boss/src/plans.js`
- **Expiry handling.** Active jobs past `started_on + expire_in` are failed with output message "job failed by timeout in active state". Failure re-inserts the job as `retry` while retry_count < retry_limit, otherwise as `failed`. With `dead_letter` set, the job is copied to the DLQ queue. — installed `plans.js` (`failJobsByTimeout`, `failJobs`)
- **Archive and drop rules:**
  - Archive moves jobs where (state ≠ failed AND completed_on < now − completedInterval) OR (state = failed AND completed_on < now − failedInterval) OR (state < active AND keep_until < now).
  - `ARCHIVE_DEFAULT = 60*60*12` (12h). `archiveFailedAfterSeconds` defaults to the completed value.
  - Drop deletes from archive where archived_on < now − deleteAfter (default '7 days').
  
  — installed `plans.js` and `attorney.js`
- **Monitoring in v10:**
  - `monitorStateIntervalSeconds` enables a periodic `countStates` query (`SELECT name, state, count(*) FROM pgboss.job GROUP BY rollup(name), rollup(state)`), emitted as a `monitor-states` event.
  - `error` and `maintenance` events are also emitted.
  - `getQueueSize(name, {before})` counts jobs with state < before (default `active`, which counts created + retry).
  
  — installed `boss.js`, `plans.js`, `index.js`
- **Expired-state discrepancy.** Some docs mention an `expired` state or count, but the current type has six states. Verify against the installed version. — [DeepWiki pg-boss job lifecycle](https://deepwiki.com/timgit/pg-boss/5-job-lifecycle) (AI-generated, secondary)
- **Newer pg-boss (12.x docs):**
  - Job fields add `heartbeatSeconds/heartbeatOn`, `deleteAfterSeconds`, `groupId`, flow dependencies, and dead-letter `source*` fields (`sourceRootId` survives redrives).
  - `findJobs(name, {id,key,data,queued})` replaces the deprecated `getJobById`.
  - `retentionSeconds` defaults to 14 days for queued jobs, and `deleteAfterSeconds` defaults to 7 days after completion.
  - `redrive()` / `previewRedrive()` move DLQ jobs back.
  - `getQueueStats()` forces fresh counts, while `getQueue()` returns cached counts.
  
  — [pgboss.io API: jobs](https://pgboss.io/api/jobs)
- **Queue stats and warnings (secondary source).** `getQueueStats` returns queuedCount (created+retry), activeCount, totalCount, and possibly ready/deferred counts. `warningQueueSize` per queue triggers a `queue_backlog` warning when queuedCount exceeds it. Warnings can be persisted with `persistWarnings`. Counts may be cached, and sources conflict on cache details. — [DeepWiki queue monitoring](https://deepwiki.com/timgit/pg-boss/13.1-queue-monitoring) (AI-generated, secondary); [pg-boss queues API](https://timgit.github.io/pg-boss/api/queues)

### Inferences (concrete SQL for pg-boss 10.x; schema `pgboss`)
- **Depth and oldest-age per queue:**
  `SELECT name, count(*) FILTER (WHERE state IN ('created','retry')) queued, count(*) FILTER (WHERE state='active') active, max(now()-start_after) FILTER (WHERE state IN ('created','retry') AND start_after<=now()) oldest_ready_age FROM pgboss.job GROUP BY name;`
  - Use `start_after <= now()` so deliberately delayed jobs, such as reminders, don't look stuck.
- **Stuck active jobs:** `state='active' AND now()-started_on > expected_p95` (before pg-boss expires them at `expire_in`).
- **Failure and retry rate over a window:** query `pgboss.job UNION ALL pgboss.archive`, filtered on `completed_on > now()-interval '1 hour'`, grouped by name and state. Retry share = `retry_count>0` / total.
  - Caveat: failed jobs vanish from the archive after `deleteAfter`, so the app should record terminal outcomes (job id, bundle id, tenant, versions, duration, error) in its own `pipeline_events` table.
  - pg-boss's `output` jsonb holds the error message for failed jobs.
- **Throughput:** completed per 5 min by queue from `completed_on`.
- **Per-tenant breakdown:** put `tenant_id` in job `data` and group by `data->>'tenant_id'`. Mind cost: v10 has no index on data fields, so prefer the app's own events table.
- **Metamonitoring:** alert if `pgboss.version.maintained_on` or `monitored_on` is older than 3× its interval, which means maintenance (expiry, archive) isn't running. Also alert if workers have zero completions while the queue is non-empty.
- **Upgrade signal:** upgrading to v12 would add native `warningQueueSize`, heartbeats (detecting dead workers faster than `expire_in`) and redrive tooling for the DLQ. This is an architecture option, not a requirement.

### Gaps
- The official v10 docs page (`docs/readme.md` on GitHub) returned 404. v10 facts come from the installed source code rather than documentation.
- I did not confirm whether pg-boss 10.3.3's `createQueue` supports `warningQueueSize`. Evidence suggests it is a later-version feature.
