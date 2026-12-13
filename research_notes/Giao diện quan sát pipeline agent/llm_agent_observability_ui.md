# LLM / AI-agent observability UI patterns (tracing, eval, monitoring, human review)

Scope: how LangSmith, Langfuse, LangGraph Studio, Braintrust, Arize Phoenix, Helicone, AgentOps (and W&B Weave, partially) design trace views, dashboards, alerts, prompt-version metrics, experiment comparison and human-in-the-loop review queues; plus company case studies and recommended production metrics. Target use: a fixed-DAG content pipeline (plan -> script -> caption/edit spec) with check chains and human approval gates. Research done Dec 2026; docs pages are current versions (many LangSmith docs moved from docs.smith.langchain.com to docs.langchain.com/langsmith/...).

## LangSmith: traces, dashboards, online evaluators/automations, alerts, annotation queues, experiments

### Takeaway
LangSmith's model is: project (environment) -> traces/runs/threads -> prebuilt + custom dashboards -> automation rules (filter + sampling rate + action) that feed online evaluators, datasets and annotation queues -> alerts with "View Runs" deep links back to the exact triggering runs. Its annotation queues are the most fully specified HITL queue design found (rubrics with conditional logic, reservations, N reviewers per run, assigned reviewers, pairwise A/B queues).

### Cited Findings
**Dashboards**
- Prebuilt dashboards are auto-generated per agent environment, opened from a "Dashboard" button on the Tracing page, with six sections: Traces (count, latency, error rate); LLM Calls (count, latency); Cost & Tokens (total and per-trace, split by token type); Tools (run counts, error rates, latency for top-5 tools); Run Types (stats for top-5 run names that are direct children of the root run = "high-level execution path"); Feedback Scores (avg numeric, category counts for categorical, top-5 feedback keys) — [LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards)
- Global group-by splits charts by user, run tag, or metadata key (not applied to Tool/Run Type charts); metadata does not propagate parent->child, so it must be attached to both root and LLM runs to group both — [LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards)
- Custom dashboards: data source = one or more environments or a single dataset (not both); metrics = count, latency and time-to-first-token (p50/p99 or avg), tokens, cost, feedback (avg/min/max), ratios such as error rate; filters at run/trace/tree level; group-by one attribute (top 20 groups) or multiple series with separate filters; viz types: line, stacked bar, KPI, ranked bar, donut, table; prebuilt dashboards can be cloned into editable custom charts; chart preview lists matching runs — [LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards)

**Automation rules / online evaluators**
- An automation = item type + filter + sampling rate + action; actions include add to dataset, add to annotation queue, trigger webhook (remote eval), extend retention. UI sampling is 0–100%, API `sampling_rate` 0–1 (e.g., 0.1 to evaluate 10% to limit cost). Rules can backfill past runs from a date only at creation. Each rule polls independently (so one rule may act before another has scored a run); thread idle time defaults to 10 min, min 2 min — [LangSmith Rules](https://docs.langchain.com/langsmith/rules)
- Online evaluators live under the Evaluators tab of a tracing project; LLM-as-judge evaluators score runs; multi-turn evaluators score whole threads; optional filter + sampling rate — [LangSmith online LLM-as-judge](https://docs.langchain.com/langsmith/online-evaluations-llm-as-judge/index.html); [LangSmith production monitoring & automations blog](https://blog.langchain.com/langsmith-production-logging-automations)
- Self-hosted: the rules queue service exposes Prometheus metrics with Datadog/Grafana dashboards — [self-host run rules metrics](https://docs.langchain.com/langsmith/self-host-run-rules-metrics)

**Alerts**
- Alert metrics: Run Count, Cost, Errors (count or % of runs), Feedback Score (avg), Latency (avg). Operators >=, >, <=, <; aggregation window 1–60 min (default 5); filters on run type, tag, error (AND-only); project-scoped — [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts)
- Channels: native Slack, PagerDuty (Events API v2; re-alert within an hour requires resolving the incident), Dynatrace, generic webhook (adds `alert_rule_attribute`, `triggered_metric_value`, `triggered_threshold`) — [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts)
- Aggregate->instance linking: Slack messages carry a "View Runs" button (opens the runs that triggered the alert) and "View Alert"; webhook payload has `runs_url` and `alert_rule_url` — [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts); feedback-score alerts are positioned for catching regressions — [LangSmith Alerts blog](https://blog.langchain.com/langsmith-alerts)

**Annotation queues (HITL)**
- Two types: single-run queues (one run or one thread at a time) and Pairwise Annotation Queues (two runs side by side; created from Datasets & Experiments by selecting exactly two experiments; runs paired chronologically; per rubric item choose A better / B better / Equal with hotkeys A/B/E) — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)
- Rubric builder: instructions shown in sidebar for every item; rubric items bound to feedback tags (tags "used in other queues" listed first); categorical items need per-category descriptions; freeform items can have a regex validator (e.g., `CASE-\d+`); "Required" blocks completion; conditional logic ("Add logic") referencing earlier items with is / is one of / is empty / is not empty and effects Require / Show / Show-and-require; hidden items' answers are deleted — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)
- Collaborator settings: "All workspace members review each run" (disables reservations); "Enable reservations" locks an item to one reviewer for a reservation length, expiring back to queue; "Number of reviewers per run" (reviewers can't see each other's feedback — blind multi-rating); "Use assigned reviewers" with statuses Needs Review / Needs Others' Review / Completed; optional reviewer-to-reviewer notes — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)
- Adding items: from run details, Traces/Runs tab bulk select (selected run or entire thread), Threads tab, automation rules (threads added once idle), experiments; max 100 items per action — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)
- Review UI: queue list has Assigned Reviewers column and "Assigned to me" filter; focused view with left item list + status, Overview; default read-only "trajectory view" scrolled to graded turn, optional Classic Trace View allowing edits of inputs/outputs; "Next (mark as completed)", "Done"; Remove from queue (⌘⌫); default dataset to push reviewed runs into; custom view can replace middle pane — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)

### Inferences
- For a fixed DAG, LangSmith's "Run Types = direct children of root" chart is essentially a per-stage (plan/script/caption) breakdown; the same idea should be a first-class per-node table in a custom ops UI.
- The "rule -> sampled queue" + "alert -> View Runs" pair is the canonical way to link aggregate metrics to concrete traces.
- Conditional rubric (e.g., "if verdict = reject, require reason category") and reservations map directly to approval gates.

### Gaps
- Could not fetch a current page describing the LangSmith trace tree/waterfall view and the experiments comparison view in detail (old observability-tab URL 404'd); no explicit SLA/aging feature for queues was found in LangSmith docs.

## Langfuse (open source): traces, sessions, scores, prompt versions/labels with metrics, annotation queues, dashboards, LLM-as-judge

### Takeaway
Langfuse's distinctive patterns are (a) prompt versions with movable labels (`production`, `latest`, custom) where rollback = moving a label, plus a per-prompt Metrics tab comparing versions on latency/tokens/cost/score, and (b) a scores-centric design where human annotations, LLM-as-judge results and user feedback are all "scores" defined by reusable score configs, which also enables judge-vs-human agreement analysis.

### Cited Findings
- Prompt versions get automatic IDs; labels mark environments, tenants, experiments; fetching with no label serves `production`; `latest` auto-points to newest; missing label returns 404 (no fallback); rollback = move `production` label to earlier version in UI; diff view compares content and config between versions; protected labels (only admins can move `production`) on Enterprise/Teams — [Langfuse prompt version control](https://langfuse.com/docs/prompt-management/features/prompt-version-control)
- Per-prompt-version metrics (Metrics tab on the prompt, compare versions): median generation latency, median input tokens, median output tokens, median generation cost, generation count, median score value, first/last generation timestamp. From a trace, clicking the prompt badge on a generation opens the prompt; its "Linked Generations" tab lists generations using it. Only generation observations are linked; fallback prompts create no link — [Langfuse link prompts to traces](https://langfuse.com/docs/prompt-management/features/link-to-traces)
- Annotation queues: New Queue requires at least one score config; optional user assignment; items can be traces, observations, or sessions; add via bulk checkbox -> Actions -> Add to queue, or per-item Annotate dropdown; "Complete + next"; keyboard shortcuts (←/→ items, ↑/↓ fields, 1–9 select option, Cmd+Enter complete and advance, ? cheatsheet); same shortcuts in inline Annotate drawer on trace pages; reviewers can add "Corrections" (corrected output); human annotations can be used to measure agreement with LLM-as-a-judge in Score Analytics and calibrate the judge; queues manageable via API — [Langfuse annotation queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues)
- Dashboards: managed dashboards Home, Cost, Latency, Usage, Agent (traffic, cost, tokens, latency, scores, tool calls); editing a managed dashboard forks a project-owned copy; widgets plot up to 5 queries (A–E) + up to 5 formulas (+ − * /) evaluated per time point (e.g., daily cost per trace); Where filters like `level:ERROR` or `metadata.feature:checkout`; chart types Line, Area, Bars over time, Bar, Top list, Pie, Table, Big number; example widgets: cost per trace/user/session, boolean score pass rate; high-cardinality fields (user, session, experiment) group-by only on bar/top list/pie/table; metadata keys can filter but not group-by; widgets shareable/exportable as JSON — [Langfuse custom dashboards](https://langfuse.com/docs/metrics/features/custom-dashboards)

### Inferences
- "Boolean score pass rate" widgets + per-prompt-version Metrics tab together give "quality pass rate per prompt version", the core regression signal after a prompt change.
- Label-based deploy/rollback is a cheap pattern to replicate for pipeline-stage prompt templates.

### Gaps
- Not verified: Langfuse LLM-as-judge evaluator configuration UI details (sampling, variable mapping) and sessions view layout; dashboard dimensions for prompt version/release not confirmed on the dashboards page.

## LangGraph Studio / LangGraph Platform: graph visualisation, live state, interrupts, time travel, replay

### Takeaway
Studio is an "agent IDE" with Graph mode (nodes traversed, intermediate state per step, push runs to datasets/playground) and Chat mode; the underlying platform persists checkpoints per thread so the UI can replay from a checkpoint, edit a node's output and Fork a new branch, and re-trigger interrupts (HITL pauses). This is the clearest example of "whole graph with live state" vs a single trace.

### Cited Findings
- Studio works with graphs deployed on LangSmith or local Agent Server; Graph mode shows nodes traversed, intermediate states, LangSmith integrations (add runs to datasets, playground); Chat mode for business users requires `MessagesState`; features: visualize graph architecture, manage assistants and threads, iterate on prompts, run experiments over a dataset, manage long-term memory, debug via time travel — [LangSmith Studio](https://docs.langchain.com/langsmith/studio)
- In Studio, selecting the edit control next to a node, changing its output, and clicking Fork creates a new forked run from that node's checkpoint; editing a human message in a thread forks conversation history — search-result summary of [Use Studio](https://docs.langchain.com/langsmith/use-studio.md) (not fetched directly)
- Time travel semantics: replay from a prior checkpoint (nodes before don't re-run; after do, so LLM results can differ); fork via `update_state` on a prior checkpoint (original history intact); `as_node` makes the update look as if a node produced it; interrupts always re-trigger on time travel and wait for `Command(resume=...)`; subgraphs only time-travelable at parent level unless `checkpointer=True` — [LangGraph time travel](https://docs.langchain.com/oss/python/langgraph/use-time-travel)
- Platform API: static breakpoints before nodes; `threads.get_history` returns checkpoints in reverse chronological order; `update_state` creates a new checkpoint; resuming past execution produces a new fork in history — [HITL time travel (LangSmith)](https://docs.langchain.com/langsmith/human-in-the-loop-time-travel)
- If a reviewer rejects an agent action at an interrupt, they can resume from the checkpoint before the action with corrective input — [LangChain frontend time travel](https://docs.langchain.com/oss/python/langchain/frontend/time-travel)

### Inferences
- For a fixed DAG with approval gates, the gate = interrupt; "reject with edits" = edit node output + fork/resume from that node; checkpoint list per run = timeline of stage outputs. A run-level graph view coloured by node status (done/running/waiting-approval/failed) plus a checkpoint scrubber is the pattern.

### Gaps
- Couldn't retrieve Studio UI-specific documentation for breakpoint toggles and per-node state panel; no screenshot-based walkthrough found.

## Braintrust, Arize Phoenix, Helicone, AgentOps, W&B Weave

### Takeaway
Braintrust is eval-first (experiment comparison with diff mode and "order by regressions", review queue with Kanban states, CI GitHub Action gating merges); Phoenix offers OpenTelemetry-style span trees with retrieval/tool detail; Helicone groups requests into sessions via slash-separated paths (a natural fit for fixed pipeline stages); AgentOps is session-first with a waterfall timeline.

### Cited Findings
- Braintrust experiment view: Details shows comparisons to other experiments; diff mode (traces only) with Base->Comparison / Comparison->Base and side-by-side thread view; score column headers show summary stats; Display > Columns > "Order by regressions"; built-in views Non-errors, Errors, Scorer errors, Unreviewed; structured filters or SQL; row detail shows input, output, expected, metadata, spans, scores with explanations, timing, tokens — [Braintrust interpret evals](https://docs.braintrust.dev/guides/evals/interpret)
- Braintrust review-queue guidance: combine score-based routing (traces below threshold, est. 5–15% of production), 100% review of high-stakes actions, random 1–5% sampling to catch drift, failure-first prioritization (errors, timeouts, complaints); split reviewers by role (engineers: tool logic/trace structure; PMs/domain experts: output quality/policy); cadence = daily triage, weekly sampled batch, sprint-level failure-tag trend analysis; review per layer with span-level score (pass/fail/borderline or 1–5) + failure tag from a taxonomy + comment; product features: reviewer assignment, email notifications, Kanban Backlog/Pending/Complete, one-click trace-to-dataset, GitHub Action posting eval results on PRs and blocking merges below threshold, online scoring with adjustable sampling; track review coverage, conversion rate (reviewed -> eval cases), regressions blocked — [Braintrust manual review workflows](https://www.braintrust.dev/articles/manual-review-workflows-ai-agent-traces) (vendor content)
- Phoenix: trace = tree of spans; LLM span shows model, invocation params, messages; retriever spans show documents with scores/order; prompt templates with variables; tool signatures; exceptions captured; projects; sessions group traces; annotations (feedback, labels, scores); metrics for latency, tokens, error rate — [Phoenix LLM traces](https://arize.com/docs/phoenix/tracing/llm-traces)
- Helicone sessions: slash-separated paths (e.g., `/task/research/web_search`) define parent/child; advice "Group by function, not by time"; same path = same colour in a duration distribution chart; filter dashboard by session name — [Helicone sessions](https://docs.helicone.ai/features/sessions)
- AgentOps: Session Drilldown (list with execution time, SDK versions; LLM calls as chat history; event-type/duration charts), Session Drawer, Session Waterfall (timeline of LLM calls, actions, tool calls, errors; click event for prompt/completion in right panel), Session Overview (meta-analysis across sessions) — [AgentOps dashboard](https://docs.agentops.ai/v2/usage/dashboard-info)
- Third-party comparison: AgentOps treats the session (not request) as the primary object, with point-in-time session replay and per-session cost; Helicone is gateway + request observability for multi-provider cost/latency — [Confident AI tool comparison](https://www.confident-ai.com/knowledge-base/compare/top-7-llm-observability-tools) (vendor-adjacent, lower reliability)

### Inferences
- Helicone's path convention (`/video/plan`, `/video/script`, `/video/caption`) + per-path colouring is a lightweight way to get a per-stage latency distribution for a fixed DAG.
- Braintrust's "Unreviewed" built-in view and Kanban states are a simple queue-status model to copy.

### Gaps
- W&B Weave: no primary documentation fetched (trace tree, evaluation comparison UI unverified). Phoenix annotation/experiments pages and Helicone dashboard metric list not fetched.

## Aggregate-to-trace linking, multi-step graph vs single trace

### Takeaway
All platforms link aggregates to instances via filterable lists: alert -> "View Runs" URL (LangSmith), chart preview lists matching runs (LangSmith), prompt version -> Linked Generations (Langfuse), dashboard filter by session name (Helicone), experiment table -> row trace (Braintrust). "Whole graph with live state" is only really offered by LangGraph Studio (graph + checkpoints per thread); others show a per-run tree/waterfall/timeline.

### Cited Findings
- LangSmith alert payload `runs_url` / Slack "View Runs" — [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts)
- LangSmith chart preview lists matching runs; "Run Types" chart = children of root (execution path) — [LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards)
- Langfuse prompt badge -> prompt -> Linked Generations — [Langfuse link to traces](https://langfuse.com/docs/prompt-management/features/link-to-traces)
- Studio Graph mode shows nodes traversed + intermediate states — [LangSmith Studio](https://docs.langchain.com/langsmith/studio)
- AgentOps waterfall + right-hand detail panel; Braintrust timeline and thread views with in-trace search — [AgentOps](https://docs.agentops.ai/v2/usage/dashboard-info); [Braintrust manual review](https://www.braintrust.dev/articles/manual-review-workflows-ai-agent-traces)

### Inferences
- Recommended layering for the target pipeline: (1) fleet dashboard (per-stage KPIs) -> (2) filtered run list -> (3) single-run DAG view with node status + checkpoint outputs -> (4) node detail (prompt version, input/output, check-chain results, cost/latency) -> (5) action (approve/reject/edit+resume, add to dataset/queue).

### Gaps
- No vendor documents a "live DAG of all in-flight runs" (fleet-level graph with counts per node); this would be a custom design.

## Human-in-the-loop queue patterns (assignment, SLA, sampling, rubric)

### Takeaway
Mature queue features: rubric bound to reusable feedback keys/score configs, required + conditional items, reservations with expiry, N blind reviewers, assigned reviewers with per-item status, keyboard-first review, corrections, push-to-dataset, and rule-based sampled routing. Explicit SLA/aging timers were not found in any vendor docs.

### Cited Findings
- LangSmith reservations, N reviewers, assigned reviewers, conditional rubric, regex validation, pairwise — [LangSmith Annotation Queues](https://docs.langchain.com/langsmith/annotation-queues)
- LangSmith rules route a sampled % of filtered runs to queues — [LangSmith Rules](https://docs.langchain.com/langsmith/rules)
- Langfuse score configs, keyboard shortcuts, corrections, judge calibration against human labels — [Langfuse annotation queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues)
- Braintrust sampling mix (score-routed 5–15%, high-stakes 100%, random 1–5%), Kanban states, notifications, span-level score + failure tag + comment — [Braintrust manual review](https://www.braintrust.dev/articles/manual-review-workflows-ai-agent-traces)
- Practitioner pattern: sample ~2% of live responses through an async judge, chart in Grafana, alert on 7-day rolling rate; alert only when rolling window (e.g., last 100) crosses threshold like 90% pass rate; another guide suggests 10–20% sampling to start — [evalshift LLM monitoring](https://www.evalshift.dev/blog/llm-monitoring); [respan LLM monitoring](https://www.respan.ai/articles/llm-monitoring) (secondary/practitioner sources; figures attributed via search summary)

### Inferences
- For auto-approved outputs of the content pipeline, adopt: random 1–5% audit sample + 100% of low-check-score/flagged items + all items for new prompt versions during a burn-in window; track judge-vs-human agreement.

### Gaps
- No primary source documented SLA timers, escalation, or queue-age metrics; would need custom design (e.g., "oldest waiting item" KPI).

## Company case studies / internal agent-ops dashboards

### Takeaway
Very little first-party engineering-blog material on internal AI-ops dashboards surfaced; available evidence is vendor case studies (Notion via Braintrust).

### Cited Findings
- Notion: started with JSONL test sets and manual review; moved to hundreds of datasets for criteria like tool usage and factual accuracy with automated scoring; claims align 70 engineers and ship new frontier models in under 24h; third-party review cites ~3 -> 30 AI-issue fixes per day — [Braintrust how-to-eval](https://www.braintrust.dev/articles/how-to-eval); [aitoolsbakery Braintrust review](https://aitoolsbakery.com/blog/braintrust-review/) (vendor/self-reported)
- Ramp, Vercel, Stripe, Zapier, Lovable listed only as Braintrust customers, no detail — [AWS Marketplace listing](https://aws.amazon.com/marketplace/pp/prodview-ne7lhck4zaqdo)
- Community example of a custom HITL scoring view built on Braintrust — [Sage AI on Medium](https://medium.com/sage-ai/building-a-human-in-the-loop-scoring-view-in-braintrust-6f1d2e303aed) (not fetched)

### Gaps
- Searches did not return first-party posts from Shopify, Notion, Intercom, Ramp, Duolingo, GitHub or Vercel engineering blogs describing internal monitoring dashboards; budget limited deeper per-company searches. Open-source dashboard templates: only LangSmith's Datadog/Grafana dashboards for self-hosted rule metrics were found ([self-host metrics](https://docs.langchain.com/langsmith/self-host-run-rules-metrics)).

## Recommended production metrics

### Takeaway
Consistent metric set across vendors: volume, latency (p50/p99, TTFT), error rate, cost and tokens (total and per trace/session/user), feedback/eval scores (avg and pass rate), per-tool/per-step stats, and per-prompt-version medians; alert on rolling windows rather than single failures.

### Cited Findings
- LangSmith prebuilt: trace count, latency, error rate, LLM call count/latency, cost & tokens per trace by token type, top tool error/latency, top run-type stats, feedback averages; custom metrics include p50/p99 latency, TTFT, error-rate ratios — [LangSmith Dashboards](https://docs.langchain.com/langsmith/dashboards)
- LangSmith alertable: run count, cost, errors (count/%), feedback score, latency over 1–60 min windows — [LangSmith Alerts](https://docs.langchain.com/langsmith/alerts)
- Langfuse: cost per trace/user/session, tokens per observation, boolean score pass rates; per prompt version median latency, tokens, cost, score, count — [Langfuse dashboards](https://langfuse.com/docs/metrics/features/custom-dashboards); [Langfuse link to traces](https://langfuse.com/docs/prompt-management/features/link-to-traces)
- Review program metrics: review coverage, reviewed->eval-case conversion rate, regressions blocked — [Braintrust manual review](https://www.braintrust.dev/articles/manual-review-workflows-ai-agent-traces)
- Cheap deterministic checks on every response (schema parse, length limit), alert on rolling-window pass rate — [evalshift](https://www.evalshift.dev/blog/llm-monitoring) (practitioner source)

### Inferences
- For the content pipeline: per-stage pass rate of check chain, first-pass approval rate at human gates, rejection reasons distribution, rework loops per item, cost/latency per finished item and per stage, waiting-for-approval age, and all sliced by prompt version.

### Gaps
- No vendor-published benchmark thresholds (e.g., "acceptable" p95 or pass-rate targets) found.
