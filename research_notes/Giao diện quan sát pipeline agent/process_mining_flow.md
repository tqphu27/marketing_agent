# Process mining and flow-visualisation patterns for a pipeline admin view

Context for the report writer: the target is an admin view of a fixed content pipeline. One "case" is one content idea moving through plan → owner approval → script → caption/edit spec → credit charge → owner approval of bundle. Cases can wait for owner input, retry, fail, or be cancelled. Every claim below has an inline URL. Where I found no reliable source, the point is in Gaps.

Source quality: the Fluxicon (Disco) material is primary and the most detailed. Celonis docs are mostly behind a sign-in, so the Celonis claims rest on search snippets of docs.celonis.com pages. PM4Py signatures come from mixed-version secondary docs. Little's Law / CFD material is mostly secondary commentary on Vacanti.

---

## 1. Process map (directly-follows graph) with frequency vs performance overlays, animation, variants, rework, bottlenecks, conformance

### Takeaway
The standard UI is a directly-follows graph (DFG). Nodes are activities and edges are "B directly followed A in the same case". You can switch the overlay between a frequency metric (absolute, case, or max-repetitions) and a performance metric (total, median, mean, min, or max duration). The primary metric sets edge thickness and colour, and a secondary metric can appear as a small label. Around the map sit a variant explorer, rework metrics (case frequency vs absolute frequency, max repetitions), bottleneck ranking by *total* duration, case-replay animation, and conformance against a target model with an allowlist.

### Cited Findings
**Map metrics and encoding (Disco, primary source)**
- Disco offers three frequency metrics. *Absolute frequency* (the default) counts total executions. *Case frequency* ignores repeats and counts the cases that passed through an activity or path. *Max repetitions* is the highest number of repeats of an activity or path within one case. — [Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)
- Disco's performance metrics are *Total duration*, which sums over all cases to "spot the high-impact areas", *Median duration* (typical, robust to outliers), *Mean duration*, *Min duration*, and *Max duration*. Unrealistically small minimums can signal data-quality problems. A near-zero maximum suggests an automated step. — [Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)
- The primary metric drives colour, shading, and arrow thickness, so thicker arrows show the main flow. An optional secondary metric is shown as smaller labels. A triangle marks the start and a stop symbol marks the end. Dashed arrows connect to activities at the very beginning or end of cases. — [Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)
- The "map metaphor" of highlighting frequent activities and paths "by color and thickness" comes from the Fuzzy Miner, and the Disco miner builds on it. — [Fluxicon, Simplification](https://fluxicon.com/book/read/simplification/)
- A secondary source (arXiv paper using Disco) confirms the three frequency levels and lists total duration (default), mean, and max as performance metrics. — [arXiv 2307.07841](https://arxiv.org/pdf/2307.07841)
- Other tools use the same concepts. Microsoft Power Automate process mining defines "case count" as the number of cases in which an activity or transition occurred, and "maximum occurrence" as the maximum repetitions in one case. ServiceNow has "Max Repeat Occurrences". — [Microsoft Learn, process-mining-visualize](https://learn.microsoft.com/power-automate/process-mining-visualize); [Microsoft Learn, Rework metrics (Minit)](https://learn.microsoft.com/en-us/power-automate/minit/rework-metrics); [ServiceNow, Apply metrics](https://www.servicenow.com/docs/r/now-intelligence/apply-metrics.html)

**Rework / loop detection**
- Loops show up as arcs that route back to earlier activities. In Fluxicon's example, one activity ran 1,107 times, nearly twice the number of cases, which signals repeated amendments. Comparing Case frequency or Max repetitions with Absolute frequency tells "a few cases looping heavily" apart from "many cases looping once". In the example, 231 of 608 cases went through one loop, and one case repeated it up to 12 times. — [Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)

**Bottlenecks**
- Fluxicon warns that analysts often look only at *average* delays, but slow paths with low frequency have little impact. It recommends *total duration* as the primary metric with mean as the secondary. — [Fluxicon blog, Analysis Tips: Bottleneck Analysis (2025)](https://fluxicon.com/blog/2025/10/analysis-tips-bottleneck-analysis/); see also [Fluxicon blog, How to perform a bottleneck analysis (2017)](https://fluxicon.com/blog/2017/01/how-to-perform-a-bottleneck-analysis-with-process-mining/)

**Animation**
- Disco's animation replays the real logged events at their actual relative timing rather than simulating them. Each token is one case. Cases *waiting between activities* are shown yellow with a red border. Activities light up blue while performed. Tokens piling up on a path merge into larger "bubbles", which highlights bottlenecks. A "synchronized" mode aligns all case start times so you can compare cases at the same elapsed time. — [Fluxicon, Analyzing Process Maps](https://www.fluxicon.com/book/read/mapview/)
- Fluxicon positions animation as a way to communicate results to non-analysts and to show co-workers a bottleneck once found. — [Fluxicon blog, bottleneck analysis 2017](https://fluxicon.com/blog/2017/01/how-to-perform-a-bottleneck-analysis-with-process-mining/)
- Disco has three analysis views per data set: Map, Statistics, and Cases. Cases allows tracing individual cases. — search snippet of [Fluxicon, Introducing Disco](https://fluxicon.com/camp/2012/7) / [Disco product page](https://fluxicon.com/disco/)

**Variants**
- UiPath defines a variant as "a specific path through the process", meaning a set of activities taken in a specific order. Its variant view shows how many distinct end-to-end paths cases took. — [UiPath docs, Introduction to process mining](https://docs.uipath.com/process-mining/automation-cloud/latest/user-guide/introduction-to-process-mining)
- Disco's Variation filter lets you focus on the top variants, after which both sliders can be set to 100% for a complete map. — [Fluxicon, Simplification](https://fluxicon.com/book/read/simplification/)
- A 2015 Apromore paper describes static (structure) and dynamic (behaviour) variant analysis. BPMN Miner discovers one model per variant sublog. — [CEUR-WS Vol-1418 paper4](https://ceur-ws.org/Vol-1418/paper4.pdf)

**Conformance (designed vs actual), Celonis**
- The Celonis Conformance Checker compares event data to a target model. Violations can be added to an *allowlist*. Allowlisted violations are treated as conformant in the checker's calculations, and allowlisting changes only the overview calculation, not the model. — search snippets of [Celonis docs, Conformance Checker](https://docs.celonis.com/en/conformance-checker.html) and [analysis – conformance checker](https://docs.celonis.com/en/analysis---conformance-checker.html) (the pages require sign-in, so this is not fully verified)
- Celonis Process Adherence Manager has a deviation allowlist (added Feb 2025), and allowlisted deviations don't affect the conformance rate. — [Celonis community product update](https://community.celonis.com/product-updates/process-adherence-manager-deviation-allowlisting-added-2025-02-13-5108)
- Celonis has a PQL function `BPMN_CONFORMS`. — [Celonis docs, bpmn_conforms](https://docs.celonis.com/en/bpmn_conforms.html) (title only seen)

**PM4Py (open-source, Python)**
- `pm4py.discover_performance_dfg(log, activity_key='concept:name', timestamp_key='time:timestamp', case_id_key='case:concept:name', ...)` returns a DFG annotated with performance. It supports `perf_aggregation_key`, business hours, and a work calendar. — [tessl mirror of pm4py 2.7 docs, process discovery](https://tessl.io/registry/tessl/pypi-pm4py/2.7.0/files/docs/process-discovery.md); [pm4py documentation](https://pm4py.fit.fraunhofer.de/documentation)
- `pm4py.format_dataframe(df, case_id=..., activity_key=..., timestamp_key=..., start_timestamp_key=...)` maps arbitrary columns to the XES-style names. The parameter is `case_id`, not `case_id_key`, and names differ across versions. — [tessl mirror, utilities conversion](https://tessl.io/registry/tessl/pypi-pm4py/2.7.0/files/docs/utilities-conversion.md)

### Inferences
- For this pipeline, the design is: a fixed-layout DFG (the 6 designed steps left-to-right plus terminal nodes Done / Failed / Cancelled), with a toggle between Cases (case frequency), Events (absolute frequency), and Max repeats, and a second toggle for edge-label duration (median, p90, total). Back-edges (e.g. owner approval → script, i.e. owner rejected) are the rework loops. Show them as curved arcs in a distinct colour, labelled with case frequency and max repetitions.
- Waits for owner input should be modelled as edge (waiting) time rather than activity time. That matches Disco's convention that time between activities is waiting time, and it makes "stuck waiting on owner" readable on the edge. Ranking bottlenecks by total waiting time per edge points at the owner-approval edges if that is where time piles up.
- Because the pipeline is designed and fixed, conformance is cheap. Define allowed transitions (designed edges plus known retry self-loops) and flag any other observed transition as a deviation, with an allowlist for accepted deviations (Celonis pattern).
- Animation is lower priority for an admin console. The "yellow token waiting between activities" encoding is worth reusing as a static "currently waiting here" badge count on each edge or node.

### Gaps
- SAP Signavio Process Intelligence and ProM: no primary sources were fetched, so I have no specific UI details for them.
- Celonis docs are sign-in gated. Process Explorer and conformance details come from search snippets.
- Apromore's current (2024–2026) variant-comparison and BPMN-overlay UI was not verified. Only a 2015 paper was found.
- UiPath conformance-checking UI specifics were not retrieved.

---

## 2. Simplification controls (activity/path sliders) and avoiding spaghetti

### Takeaway
Disco-style tools use two sliders. *Activities* keeps the N most frequent activities, and at minimum shows the most frequent variant. *Paths* hides less frequent edges but never disconnects a node. They change only what is drawn, not the statistics. Van der Aalst warns that frequency-filtered DFGs are easy to misread: after nodes are removed, an edge means "follows, modulo removed activities". For a small fixed pipeline, a fixed layout plus case-level filters beats sliders.

### Cited Findings
- With both sliders at 100%, the map is "an exact representation" of the data. The Paths slider "gradually reduces the arcs... by hiding less frequent transitions". Even at its lowest point it keeps enough paths so low-frequency activities aren't left disconnected. At its lowest, the Activities slider shows only the activities of the most frequent variant. — [Fluxicon, Simplification](https://fluxicon.com/book/read/simplification/)
- The sliders are not filters. Statistics, cases, and variants stay based on the full data set. Variant-based simplification fails for unstructured processes with no dominant variants, but the sliders still work there. — [Fluxicon, Simplification](https://fluxicon.com/book/read/simplification/)
- Celonis Process Explorer uses two multi-sliders. Moving up adds the next most common activity or connection, and moving down removes the least frequent one displayed. A community workaround pins an activity via the eye icon, but the pin may reset when sliders move. — search snippets of [Celonis Process Explorer](https://help.celonis.com/cpm47/en/process-explorer) and [Celonis community thread](https://community.celonis.com/process-analysis-5/always-display-certain-activity-in-process-explorer-3007)
- Van der Aalst (2019) says DFGs are "often used and wrongly interpreted". They are simplified by frequency thresholds, and concurrency or flexible ordering produces spaghetti DFGs with loops even when each activity runs at most once. — [van der Aalst, "A practitioner's guide to process mining: limitations of the directly-follows graph" (Procedia CS 2019)](https://www.vdaalst.com/publications/p1101.pdf)
- After vertex removal, some edges no longer mean direct succession. They should be read as "B directly follows A modulo removed activities". Frequency-based filtering of activities does not fix problems caused by chaotic activities. — search snippets of [Leemans et al. / arXiv 1711.01287](https://ar5iv.labs.arxiv.org/html/1711.01287) and [vdaalst p1056](https://www.vdaalst.rwth-aachen.de/publications/p1056.pdf)

### Inferences
- With roughly 6 designed activities plus retry/fail/cancel, spaghetti mainly comes from (a) retries logged as separate events, (b) lifecycle noise (start/complete/error as separate activities), and (c) parallel sub-steps. Mitigations:
  1. Collapse lifecycle into one node per step, with retries as a self-loop count.
  2. Pin the designed layout and don't auto-layout.
  3. Draw undesigned edges only when their case frequency is above a threshold, or behind a "show deviations" toggle.
  4. Prefer filters (date range, brand, outcome, variant) over sliders, because filters change statistics consistently.
- If the pipeline later gains parallel steps (e.g. caption and edit spec running concurrently), a DFG will show false loops between them, as van der Aalst warns. In that case, model them as one composite step or use a start/complete-aware view.

### Gaps
- I did not find documented exact slider algorithms (e.g. Disco's path-retention rule) beyond the qualitative description above.

---

## 3. Event-log minimum schema and object-centric process mining (OCEL)

### Takeaway
The minimum is case id + activity + timestamp. Resource and lifecycle transition (start/complete) are strongly recommended, because without start timestamps you cannot separate processing time from waiting time. OCEL 2.0 generalises this to events linked to multiple typed objects (E2O) plus object-to-object relations (O2O). That fits pipelines where one idea spawns several artifacts (script, caption, bundle, credit transaction).

### Cited Findings
- PM4Py's default column names follow XES: `case:concept:name` (case id), `concept:name` (activity), `time:timestamp`. `format_dataframe` optionally takes a `start_timestamp_key` for interval events. — [tessl mirror, pm4py utilities conversion](https://tessl.io/registry/tessl/pypi-pm4py/2.7.0/files/docs/utilities-conversion.md); [tessl mirror, process discovery](https://tessl.io/registry/tessl/pypi-pm4py/2.7.0/files/docs/process-discovery.md)
- XES is IEEE Std 1849 (current revision 1849-2023, superseding 1849-2016). The standard extensions include Concept, Lifecycle, Organizational (org:resource), and Time. — [IEEE SA, 1849-2023](https://standards.ieee.org/standard/1849-2023.html); [Wikipedia, IEEE 1849](https://en.wikipedia.org/wiki/IEEE_1849); [xes-standard.org](https://xes-standard.org/); [IEEE TF-PM, standard extensions](https://www.tf-pm.org/resources/xes-standard/about-xes/standard-extensions)
- The XES WG approved an Artifact Lifecycle extension on 5 Dec 2018. A Springer chapter says the lifecycle extension "specifies a default activity lifecycle" as a state machine. — [IEEE TF-PM XES WG news](https://www.win.tue.nl/ieeetfpm/shared/xeswg/news.html); [Springer chapter 978-3-031-08848-3_6](https://link.springer.com/10.1007/978-3-031-08848-3_6)
- OCEL 2.0 (spec dated Oct 2023) adds O2O relations next to E2O relations, qualifiers on both, and evolving object attribute values. It has three exchange formats: relational (SQLite), XML, and JSON. — [OCEL 2.0 Specification, arXiv 2403.01975](https://arxiv.org/abs/2403.01975); [OCEL 2.0 Resources, arXiv 2403.01982](https://arxiv.org/abs/2403.01982)
- E2O relations are mostly used for discovery and conformance, while O2O relations are mostly used for filtering and querying. — search snippet of [Object-Centric Event Logs: Specifications, Comparative Analysis and Refinement, arXiv 2405.12709](https://arxiv.org/pdf/2405.12709)

### Inferences
Proposed minimal Postgres table for this pipeline (XES-compatible, OCEL-lite):

```sql
CREATE TABLE pipeline_event (
  id            bigserial PRIMARY KEY,           -- tie-breaker for equal timestamps
  case_id       uuid        NOT NULL,            -- content idea id  (XES case:concept:name)
  activity      text        NOT NULL,            -- 'plan','owner_approval','script','caption_spec','credit_charge','bundle_approval','cancelled','failed'
  lifecycle     text        NOT NULL,            -- 'scheduled'|'start'|'complete'|'waiting'|'failed'|'retry'|'cancelled'  (XES lifecycle:transition-like)
  ts            timestamptz NOT NULL,            -- time:timestamp
  resource      text,                            -- org:resource: agent name / 'owner' / 'system'
  attempt       int         DEFAULT 1,           -- retry number
  outcome       text,                            -- approved/rejected/error code
  objects       jsonb       DEFAULT '{}'         -- OCEL-lite E2O: {"script_id":..,"credit_txn_id":..,"bundle_id":..}
);
CREATE INDEX ON pipeline_event (case_id, ts, id);
CREATE INDEX ON pipeline_event (activity, lifecycle, ts);
```

- Recording `start` and `complete` (or `waiting` for owner-wait entry) is what lets the UI separate agent processing time, owner waiting time, and queue time. This is the most important design choice for "where do they get stuck".
- Full OCEL is overkill for one case notion. The `objects` jsonb column keeps an export path to OCEL 2.0 (E2O with qualifier = key name) if credit transactions or bundles later need their own lifecycle analysis.

### Gaps
- I couldn't retrieve the exact list of XES standard lifecycle transitions (e.g. schedule/start/complete/suspend/resume/ate_abort) from a primary source in this session, so verify against IEEE 1849-2023 or xes-standard.org before copying names.

---

## 4. Operational / real-time process monitoring (process intelligence, Action Flows, SLA alerts)

### Takeaway
Commercial tools pair the analytical map with a near-real-time "detect record → act" layer. In Celonis, Triggers (or Signals detected by Smart Sensors in Skills) fire Action Flows or create alerts for newly detected records. Predictive SLA-risk alerting is not a documented out-of-the-box recipe. The usual route is a custom query-based trigger. For this pipeline, the equivalent is a periodic SQL job that flags cases whose current age in step exceeds a threshold (e.g. that step's historical p85).

### Cited Findings
- Celonis Triggers detect relevant record items in platform data and can execute Action Flows for newly detected items. The Watch Trigger module exposes record attributes from the Knowledge Model as outputs. — search snippets of [Celonis docs, creating triggers](https://docs.celonis.com/en/creating-triggers.html), [creating an action flow with a trigger](https://docs.celonis.com/en/creating-an-action-flow-with-a-trigger.html), [knowledge model – triggers](https://docs.celonis.com/en/knowledge-model---triggers.html)
- A Smart Sensor watches for a defined data incident (a Signal). After a Skill is published, it checks for new incidents constantly and runs "Create Alert" automatically. — search snippets of [Celonis docs, configuring signals and skills](https://docs.celonis.com/en/configuring-signals-and-skills.html), [create alerts](https://docs.celonis.com/en/create-alerts.html), [signal details](https://docs.celonis.com/en/signal-details.html)
- A Celonis community thread asks about notifying on *risk* of missing an SLA before breach, with no confirmed product answer in the results. Another thread says Process Adherence Manager has no direct Action Flow integration, and the workaround is a PQL query to start an action flow. — [Celonis community, SLA breach notification](https://community.celonis.com/general-product-q-a-2/sla-breach-notification-can-celonis-send-the-trigger-notification-to-pre-defined-emails-based-on-a-risk-of-missing-an-sla-target-942); [Celonis community, PAM → Action Flow](https://community.celonis.com/process-analysis-5/how-can-i-connect-process-adherence-manager-results-to-an-action-flow-in-celonis-5776)
- Celonis marketing claims the platform can identify customers at risk of SLA breach in the coming days. This is vendor marketing, not a how-to. — [Celonis blog, field service SLA](https://www.celonis.com/blog/getting-field-service-right-how-to-fix-service-level-agreement-breaches)

### Inferences
- Case-level alert rules for this pipeline:
  - (a) Stuck: the case is in a `waiting`/`start` state longer than that step's p85 historical duration (amber) or p95 (red).
  - (b) Loop: attempt or rework count is at or above N.
  - (c) Failed with no retry scheduled.
  - (d) Credit charged but bundle not approved after X hours.
  - (e) Owner-wait aging, to drive owner reminders.
- Implement these as SQL views polled by a cron job or `pg_cron`, with an "alerts" list in the admin view that links to the case timeline. This is a cheap equivalent of Trigger → Action Flow.

### Gaps
- UiPath, Signavio, and Apromore real-time monitoring features were not researched in depth.

---

## 5. Flow-metric UX patterns: value stream mapping, CFD, WIP/aging, Little's Law, ActionableAgile / Jira / Linear

### Takeaway
Four metrics matter: WIP, cycle time, throughput, and work item age. ActionableAgile's charts are the reference designs:
- **Cycle time scatterplot**: one dot per finished item, with percentile lines.
- **Aging WIP chart**: x = workflow stage, y = current age of in-flight items, with the scatterplot's percentile lines overlaid as risk bands.
- **Cumulative flow diagram (CFD)**: a vertical slice gives WIP, a horizontal slice gives approximate cycle time, and the slope of "done" gives throughput.

Little's Law (avg cycle time = avg WIP / avg throughput) holds only under conditions such as all work that enters eventually leaving, consistent units, and roughly stable WIP.

### Cited Findings
- On ActionableAgile's cycle time scatterplot, each dot is a completed item and its height is its cycle time. Percentile lines read as "XX% of the time, our work items finish in X days or less". Vacanti's slides use the 85th percentile as a forecast. — [ActionableAgile Aging WIP (legacy Confluence)](https://55degrees.atlassian.net/wiki/spaces/ActionableAgile/pages/386039901); [Vacanti slides](https://www.slideshare.net/agilemtl/actionable-agile-metrics-for-predictability-daniel-vacanti); [Scrum.org, Getting 85% with ActionableAgile pt 2](https://www.scrum.org/resources/blog/getting-85-agile-metrics-actionableagile-part-2)
- On the Aging WIP chart, each dot is an in-progress item, the x-axis is the workflow stage, and the y-axis is age so far. Overlaying the scatterplot percentiles shows how at risk an item is of not finishing within the expected time. The legacy page says age is *cumulative* age (not time in the current state) and is computed like cycle time with +1 day. — [ActionableAgile Aging WIP (legacy)](https://55degrees.atlassian.net/wiki/spaces/ActionableAgile/pages/386039901) (legacy page, so details may be outdated)
- Vacanti recommends checking aging WIP daily for predictability. — [Scrum.org, Want to be more predictable? Do these two things every day](https://www.scrum.org/resources/blog/want-be-more-predictable-do-these-two-things-every-day) (title-level evidence)
- Predicting each in-flight item's final cycle time from historical average time-in-column, plotted on an SPC-style chart, lets you flag exceptions early. — [Scrum.org, Detecting flow issues using predictive cycle time charts](https://www.scrum.org/resources/blog/detecting-flow-issues-using-predictive-cycle-time-charts-origin-kanbanflow-work-item-aging-metric)
- Reading a CFD: a vertical line gives WIP, a horizontal line gives lead time, the slope of "done" is throughput, and the slope of the top line is the arrival rate. Vacanti's form of Little's Law is Avg Lead Time = Avg WIP / Avg Output. — [Jack Vinson, Little's Flaw and CFDs](https://jackvinson.squarespace.com/blog/2012/06/12/littles-flaw-and-cfds)
- Little's Law assumptions: consistent units, everything that enters eventually leaves, and WIP roughly the same at the start and end of the period. Removing a lot of WIP suddenly "breaks the math". — [Planview Viz, How does Viz use Little's Law](https://success.planview.com/Planview_Viz/FAQs/General/How_does_Viz_use_Little's_Law%3F); [Businessmap, Little's Law](https://businessmap.io/continuous-flow/littles-law); Vacanti's book chapter structure: [Actionable Agile Metrics sample PDF](https://s3.amazonaws.com/samples.leanpub.com/aamfp-10th-sample.pdf)
- Jira Control Chart shows cycle/lead time per issue with average, rolling average, and standard-deviation band. The rolling average is issue-based: each issue plus X issues before and after, with the window set at 20% of displayed issues (odd, minimum 5). A narrow band means more predictable cycle times. Atlassian advises excluding non-completed work. — [Atlassian, Control Chart](https://confluence.atlassian.com/jirasoftware/control-chart-1688899022.html); [Atlassian, rolling average methods](https://confluence.atlassian.com/jirasoftwareserver106/comparing-different-methods-of-calculating-the-rolling-average-on-the-control-chart-1573490684.html)

### Inferences
- Map the flow metrics directly onto the pipeline:
  - WIP per step: count of open cases whose latest event is in that step.
  - Cycle time: case created → terminal state, split by outcome.
  - Throughput: completed bundles per day.
  - Age: now − case start, plus time in current step.
- An Aging WIP chart, with columns = the 6 steps (with "waiting for owner" as an explicit sub-column) and dots = open cases coloured by p50/p85/p95 bands from completed cases, is probably the single most useful "where are they stuck" view. It complements the DFG, which shows *how* cases flowed historically, with a view of what is stuck *now*.
- Exclude cancelled and failed cases from cycle-time percentiles, or show them separately. This follows Jira's "exclude non-completed work" advice. Little's Law checks are only meaningful when cancelled cases are counted as departures.
- Value stream mapping's distinction between process time and wait time maps onto the start/complete vs waiting lifecycle. A "flow efficiency = active time / total time" figure per case can be derived from it.

### Gaps
- Linear's Insights cycle-time charts: no source found. Kanban University material and Jira's CFD page were not retrieved.
- No primary source was fetched for value stream mapping specifically, so the VSM claims above are inference.

---

## 6. Cheap implementation on Postgres (DFG counts, durations, percentiles)

### Takeaway
A DFG is one `LEAD()` window over events partitioned by case and ordered by timestamp (plus id as a tie-breaker), grouped by (activity, next_activity). Durations come from the same window (next_ts − ts). Percentiles come from `percentile_cont` (an ordered-set aggregate). Variants are `string_agg(activity ORDER BY ts)` per case, grouped. Literature notes that naive SQL for directly-follows is a nested self-join that performs badly, which is why window functions are the practical approach.

### Cited Findings
- Retrieving all directly-follows relations is "relatively difficult to phrase in SQL". The standard nested form performs badly, and the TU/e authors propose a native DIRECTLYFOLLOWS operator, which is not available in PostgreSQL. — [Dijkman et al., Native Directly Follows Operator, arXiv 1806.01657](https://arxiv.org/abs/1806.01657); [TU/e PA group page](https://pa.win.tue.nl/native-directly-follows-operator/)
- PostgreSQL `lead(value [, offset [, default]]) OVER (...)` relates each row to a subsequent row in the same window frame. It returns NULL past the partition end unless a default is given. — [Neon docs, window LEAD](https://neon.com/docs/functions/window-lead); [Neon PostgreSQL tutorial, LEAD](https://neon.com/postgresql/window-function/postgresql-lead-function)
- LEAD/LAG never cross partition boundaries, so partitioning by case id keeps pairs within a case. — [Varsity Tutors, LAG/LEAD](https://www.varsitytutors.com/practice/subjects/sql/lessons/lag-lead)

### Inferences
These sketches are my own and untested. They assume the `pipeline_event` table above, with one row per step-completion, or `lifecycle='complete'` rows filtered.

```sql
-- 1) DFG with frequency + performance (edge = waiting/transition time)
WITH e AS (
  SELECT case_id, activity, ts,
         LEAD(activity) OVER w AS next_act,
         LEAD(ts)       OVER w AS next_ts
  FROM pipeline_event
  WHERE lifecycle = 'complete' AND ts >= now() - interval '30 days'
  WINDOW w AS (PARTITION BY case_id ORDER BY ts, id)
)
SELECT activity, COALESCE(next_act,'__END__') AS next_act,
       COUNT(*)                         AS abs_freq,
       COUNT(DISTINCT case_id)          AS case_freq,
       percentile_cont(0.5)  WITHIN GROUP (ORDER BY next_ts - ts) AS p50,
       percentile_cont(0.9)  WITHIN GROUP (ORDER BY next_ts - ts) AS p90,
       SUM(next_ts - ts)                AS total_dur      -- Fluxicon: rank bottlenecks by total
FROM e GROUP BY 1,2;

-- 2) Max repetitions per activity (rework)
SELECT activity, MAX(n) AS max_rep, COUNT(*) FILTER (WHERE n>1) AS cases_with_rework
FROM (SELECT case_id, activity, COUNT(*) n FROM pipeline_event
      WHERE lifecycle='complete' GROUP BY 1,2) x GROUP BY 1;

-- 3) Variants
SELECT variant, COUNT(*) AS cases,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY dur) AS p50_cycle
FROM (SELECT case_id, string_agg(activity, '>' ORDER BY ts, id) AS variant,
             MAX(ts)-MIN(ts) AS dur
      FROM pipeline_event WHERE lifecycle='complete' GROUP BY case_id) v
GROUP BY variant ORDER BY cases DESC;

-- 4) Aging WIP: current step + age for open cases
SELECT DISTINCT ON (case_id) case_id, activity AS current_step, lifecycle,
       now() - ts AS time_in_state
FROM pipeline_event
WHERE case_id NOT IN (SELECT case_id FROM pipeline_event WHERE activity IN ('done','cancelled','failed'))
ORDER BY case_id, ts DESC, id DESC;
```

Notes on these queries:
- Include `id` in `ORDER BY` as a tie-breaker for identical timestamps. This is common when an agent emits several events in the same millisecond.
- For scale, materialise query 1 nightly (materialized view, or an incremental table keyed by day/activity/next_act) and compute live only for the last 24h. A fixed 6-step pipeline produces a tiny DFG, so the cost is the window scan, which the `(case_id, ts, id)` index helps.
- Conformance check: create an `allowed_transition(activity, next_act)` table seeded with the designed edges and known retry self-loops. A `LEFT JOIN` from query 1 where the allowed row is NULL gives the deviations list.
- The PM4Py route as a cheaper prototype: export the table to a DataFrame, call `format_dataframe` then `discover_performance_dfg` to cross-check the SQL numbers ([tessl pm4py docs](https://tessl.io/registry/tessl/pypi-pm4py/2.7.0/files/docs/process-discovery.md)).

### Gaps
- I found no published, benchmarked PostgreSQL process-mining implementation. The SQL above is a design sketch, not sourced code.
- I did not verify PM4Py exact signatures against the installed version. The docs differ across versions (e.g. `case_id` vs `case_id_key`).
