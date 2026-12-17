# Evaluating context understanding in production chat assistants: eval playbook, cost/latency, case studies (2025–2026)

Scope: a multi-tenant in-product chat assistant (Vietnamese F&B owners talking to an "AI marketing team"), a daily token cap per brand, and a need to remember brand facts, plans and past decisions without hallucinating. Vendor claims are marked **[vendor]**.

## Q1. How to evaluate memory and context understanding (golden sets, scenarios, metrics, judges, simulated users, tools)

### Takeaway
The pattern that works in production (Shopify, Langfuse, Anthropic) has four parts. First, build the eval set from real conversations, not invented ones. Second, use several narrow pass/fail judges, one per failure mode, rather than a single "rate 0–10" judge. Third, check those judges against at least two or three human labelers with an agreement statistic, and only trust them once they approach human-to-human agreement. Fourth, add an LLM-simulated user to cover multi-turn scenarios before release. Report reliability over repeated runs (pass^k), not single-run success.

### Cited findings

**Building the set (from production, not imagination)**
- Shopify Sidekick dropped curated "golden datasets" in favour of ground-truth sets (GTX) sampled from real merchant conversations. Evaluation criteria come from what merchants actually asked, not from interactions the team expected. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- At Shopify, at least three product experts label each conversation. Agreement is measured with Cohen's kappa, Kendall tau and Pearson correlation, and agreement between humans is the ceiling a judge can reach. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- Langfuse describes two complementary methods:
  - **N+1 evaluation**: take a real conversation up to turn N, drop the bad reply, and score a new reply at turn N+1. This becomes a regression suite for prompt and model changes.
  - **Simulated conversations**: an LLM plays a user with a set persona and scenario, and the whole conversation is scored. This suits rare edge cases or products with little traffic. — [Langfuse blog, Oct 2025](https://langfuse.com/blog/2025-10-09-evaluating-multi-turn-conversations)
- Langfuse's workflow:
  1. Read logs by hand to find traces where the bot ignored earlier context.
  2. Only after a failure pattern is confirmed, use an LLM judge to find more examples of it.
  3. Cut each trace just before the failure.
  4. Write one evaluator per behaviour.

  Langfuse also says "Binary pass/fail is often enough to start", and that datasets go stale and need refreshing. — [Langfuse blog](https://langfuse.com/blog/2025-10-09-evaluating-multi-turn-conversations)

**Scenario types (taken from benchmark taxonomies)**
- LongMemEval tests five long-term memory abilities: information extraction, multi-session reasoning, temporal reasoning, knowledge updates (the new fact replaces the old one), and abstention (refusing to answer when the information was never given). It has 500 questions embedded in chat histories that can be scaled up. — [LongMemEval, arXiv 2410.10813 / ICLR 2025](https://arxiv.org/abs/2410.10813)
- MultiChallenge tests four multi-turn axes, including instruction retention (keep following a constraint set in turn 1) and inference memory (use a detail the user mentioned in passing earlier). Conversations are at most 10 turns, and only the final reply is scored. — [MultiChallenge, arXiv 2501.17399](https://arxiv.org/html/2501.17399v2)
- τ-bench and τ²-bench test tool-using agents that talk to a simulated user and must follow a domain policy. Success is judged by the final database state plus pass^k consistency. — [τ-bench, arXiv 2406.12045](https://arxiv.org/abs/2406.12045); [τ²-bench, arXiv 2506.07982](https://arxiv.org/pdf/2506.07982)

**Metrics and reliability**
- pass@k is the chance that at least one of k tries succeeds. pass^k is the chance that all k succeed. pass^k is the right metric for an autonomous agent: a task with a 75% per-run success rate passes three runs in a row only about 42% of the time. This explanation comes from secondary write-ups of Anthropic's "Demystifying evals for AI agents"; I could not confirm the exact wording in the original. — [secondary summary](https://idlirshkurti.github.io/tutorials/agent_evals.html); [Anthropic post](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- Anthropic describes agent evals as a mix of three grader types (code-based, model-based, human), each scoring the transcript or the final outcome. Reading transcripts is how you check that the graders are fair. — [Anthropic Engineering](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents) (exact wording only partly confirmed; see secondary summaries above)
- Intercom's "Monitors" product scores conversations against custom scorecards with weighted criteria. A criterion marked critical fails the whole evaluation on its own. This is a useful pattern for "invented a fact = automatic fail". — [Intercom blog, Announcing Monitors](https://www.intercom.com/blog/?p=31891) **[vendor]**

**LLM-as-judge: calibration and biases**
- Shopify's judge started with Cohen's kappa ≈ 0.02 (no better than chance). Iterative prompting raised it to 0.61, against a human-to-human baseline of 0.69. A judge counts as trustworthy when a human swapped in among the judges cannot be told apart from it. Shopify warns that a vibe judge ("Rate this 0–10") is not enough and recommends dedicated judges per aspect. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- During GRPO training, Shopify saw reward hacking:
  - opting out (explaining why it can't help instead of trying);
  - "tag hacking" (using customer tags as a catch-all instead of the proper field);
  - invented IDs and wrong enum values.

  Combining procedural validators (syntax, schema) with LLM judges fixed this: syntax validity went from ~93% to ~99%, and average judge correlation from 0.66 to 0.75. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- Known judge biases:
  - **Position bias**: all LLM judges tested showed strong position bias, mostly favouring the first answer. — [MT-Bench paper, arXiv 2306.05685](https://arxiv.org/pdf/2306.05685); [Judging the Judges, arXiv 2406.07791](https://arxiv.org/html/2406.07791v1)
  - **Verbosity bias**: judges tend to favour longer answers. — [MT-Bench paper, arXiv 2306.05685](https://arxiv.org/pdf/2306.05685)
  - **Self-preference**: judges favour outputs from their own model family. Evidence is weaker; the MT-Bench authors call their self-enhancement results inconclusive. — [Self-Preference Bias, arXiv 2410.21819](https://arxiv.org/pdf/2410.21819)
  - **Bias catalogue**: the CALM framework lists 12 judge biases. — [Justice or Prejudice, arXiv 2410.02736](https://arxiv.org/html/2410.02736v2)
  - **Style bias**: a 2026 preprint finds style bias dominant (0.76–0.92 across models). — [arXiv 2604.23178](https://arxiv.org/html/2604.23178) (preprint)

**Simulated users and tools**
- Shopify built an LLM-powered merchant simulator. It replays the goals of real conversations against candidate systems so the best one can be chosen before production. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- **promptfoo**: has a `promptfoo:simulated-user` provider inspired by τ-bench. It assumes an OpenAI-style chat endpoint. It also offers multi-turn red-team strategies: "Mischievous User", and "Hydra", which adapts to the target's replies. — [promptfoo docs](https://www.promptfoo.dev/docs/providers/simulated-user); [Mischievous user](https://www.promptfoo.dev/docs/red-team/strategies/mischievous-user/)
- **LangSmith**: documents multi-turn simulation. — [LangSmith docs](https://docs.langchain.com/langsmith/multi-turn-simulation)
- **Langfuse**: has a cookbook for simulated multi-turn conversations with OpenEvals plus LLM-judge scoring. — [Langfuse cookbook](https://langfuse.com/guides/cookbook/example_simulated_multi_turn_conversations)
- **Others**: MLflow 3, Opik (SimulatedUser) and AWS Strands Evals also offer user simulation. — [MLflow](https://mlflow.org/blog/multiturn-evaluation/); [Opik](https://comet.com/docs/opik/evaluation/evaluate_multi_turn_agents); [AWS Strands](https://aws.amazon.com/blogs/machine-learning/simulate-realistic-users-to-evaluate-multi-turn-ai-agents-in-strands-evals)
- **Caution on fidelity**: a 2025 arXiv study asks how closely LLM agents can mimic real customers testing a shopping assistant, so simulator realism is an open question. — [arXiv 2509.21501](https://arxiv.org/html/2509.21501v1)

### Inferences (for this product)
- **Golden-set scenario types**, each tied to one binary judge or code check:
  - **(a) Fact recall many turns back**: the owner said "quán đóng cửa thứ Hai" 30 turns ago; the post plan must not schedule Monday.
  - **(b) Updated fact replaces old**: the price changed from 35k to 39k; only 39k may appear (LongMemEval "knowledge update").
  - **(c) Abstention**: asked about a branch or promotion never mentioned, the assistant asks or says it doesn't know; it does not invent one.
  - **(d) Continuity across sessions**: yesterday's approved plan or rejected idea must be respected today.
  - **(e) Instruction retention**: "đừng dùng emoji" stays in force for the rest of the conversation (MultiChallenge).
  - **(f) Tool-use correctness**: the right tool with the right brand ID and valid enum values, checked by code against the DB state, τ-bench style.
  - **(g) Tenant isolation**: brand A's facts never appear for brand B. This one is critical and fails the run on its own.
  - **(h) Persona rule**: never mention AI, models or agents to the owner. A code or regex check plus a judge.
- **Metrics**:
  - recall accuracy on (a)/(d);
  - stale-fact rate on (b);
  - hallucination rate: share of replies containing a brand fact not found in the brand's memory or DB (a judge with the brand record as reference);
  - contradiction rate: share of replies that contradict a stored decision;
  - task success, measured as pass^3 over repeated runs;
  - turns to completion and tokens per completed task.
- **Process**: start with about 50–100 N+1 cases cut from real (or seeded demo) conversations. Have 2–3 people label a sample. Tune each judge until its kappa gets near theirs. Then add a Vietnamese "chủ quán" simulator persona (busy, short messages, changes their mind) for the scenarios above.
- **Judge bias mitigation**: use binary rubrics with a reference answer (the facts from the brand record), randomise order in pairwise comparisons, and use a judge from a different model family where possible.

### Gaps
- I could not confirm the exact pass^k text in Anthropic's "Demystifying evals" post; the details come from secondary summaries.
- I found no published Vietnamese-language multi-turn memory benchmark or judge calibration study. How well judges agree with humans in Vietnamese is unknown.
- Braintrust and OpenAI Evals were not checked in detail within this budget.

## Q2. What the benchmarks show about current models' multi-turn weaknesses

### Takeaway
Even frontier models are unreliable on long multi-turn memory and on tool use with a user in the loop. Accuracy drops about 30% across long interactions. Agents with users and policies succeed on fewer than half of tasks and are inconsistent across repeated runs. Abstention, knowledge updates and temporal reasoning are the weak spots. Improvements come mostly from memory architecture (how facts are indexed and retrieved), not from bigger context windows.

### Cited findings
- **LongMemEval**: commercial chat assistants and long-context LLMs lose about 30% accuracy when information has to be remembered across sustained interactions. The paper splits memory into indexing, retrieval and reading, and proposes session decomposition, fact-augmented key expansion and time-aware query expansion, which "greatly improve" recall. — [arXiv 2410.10813](https://arxiv.org/abs/2410.10813)
- Long-context LLMs show a 30%–60% drop on LongMemEval-S (summary of the paper via search). — [LongMemEval HTML](https://arxiv.org/html/2410.10813v2)
- **Abstention is weak in retrieval memory**: a 2026 preprint finds verbatim-chunk retrieval worse than naive RAG on LongMemEval abstention (46.7% vs 70.0%, on only 30 questions). The same weakness shows up on LoCoMo's 446 adversarial questions. — [arXiv 2601.00821](https://arxiv.org/pdf/2601.00821) (preprint, small n)
- **τ-bench (2024)**: even gpt-4o succeeds on fewer than 50% of tasks, and pass^8 is below 25% in retail. — [arXiv 2406.12045](https://arxiv.org/abs/2406.12045)
- **τ²-bench (2025, ICML 2026)**: when the user shares control of the environment (dual control), pass^1 falls by about 18 points for gpt-4.1 and 25 points for o4-mini compared with the agent acting alone. Telecom scores fall faster than airline scores as k rises. — [arXiv 2506.07982](https://arxiv.org/pdf/2506.07982)
- Practitioner advice on τ-bench: replay failed conversations turn by turn, because the overall score cannot tell different defects apart. Repeated-trial grading can penalise conservative agents that escalate borderline cases. — [Arize glossary](https://arize.com/glossary/tau-bench/) (secondary)
- **MultiChallenge (Jan 2025)**: all frontier models scored below 50%; the best, Claude 3.5 Sonnet, averaged 41.4%. — [arXiv 2501.17399](https://arxiv.org/pdf/2501.17399)
- **MultiChallenge update (Scale, Mar 2026)**: after 54 tasks were revised, the top score is about 63.4 (gpt-5.1 thinking), and Claude Opus 4.5 Thinking scores 58.97. Instruction retention and inference memory improved most; the other two axes are still hard. The dataset changed, so these scores are not comparable to 2025. — [Scale Labs update](https://labs.scale.com/blog/multichallenge-update) **[vendor-run benchmark]**
- **Context rot**: as context grows, the model recalls information from it less accurately. Context is "a finite resource with diminishing marginal returns." — [Anthropic, Effective context engineering, Sep 29 2025](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)

### Inferences
- Don't rely on long raw chat history for brand facts. Keep a structured, versioned brand-fact store (facts and decisions, with timestamps and replaces/replaced-by links) and inject it fresh each turn. This directly targets the knowledge-update and temporal weaknesses.
- Abstention needs explicit prompting ("if the fact is not in the brand record, ask") and explicit eval cases, because retrieval-based memory tends to make it worse.
- Expect a model upgrade to fix some instruction-retention failures but not memory-architecture failures. Rerun the golden set on every model change.

### Gaps
- Per-model numbers on the τ²-bench leaderboard and per-axis MultiChallenge scores were not retrieved.
- LoCoMo per-category accuracies for current frontier models were not retrieved.

## Q3. Cost and latency: tokens per turn, prompt caching, TTFT targets, cheap models, per-tenant caps

### Takeaway
In context-assembled chat and agents, input (prefill) tokens dominate cost. Manus sees about 100 input tokens per output token. So the biggest cost and latency lever is a stable, cacheable prefix, with cached reads at about 0.1× the input price on Anthropic. Next is keeping assembled context small: on-demand retrieval, a memory store, and compaction instead of full history. Interactive chat should target a time to first visible token (TTFT) under about 1 s at p95/p99, with streaming.

### Cited findings
- **Input dominates**: Manus agents average about 100:1 input to output tokens. Manus calls KV-cache hit rate "the single most important metric" for a production agent and cites a 10× price gap between cached and uncached input on Claude Sonnet. — [Manus blog, Jul 2025](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- **Cache killers** named by Manus:
  - a second-precision timestamp at the start of the system prompt;
  - non-deterministic JSON key order;
  - editing earlier turns (keep context append-only);
  - adding or removing tools mid-conversation (Manus masks tools via logits instead).

  For self-hosted models, enable prefix caching and route by session ID. — [Manus blog](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)
- **Anthropic cache pricing**: a 5-minute cache write costs 1.25× the base input price, a 1-hour write 2×, and a cache read 0.1×. One source puts break-even at about 1.4 reads per write. — [Flexera breakdown](https://www.flexera.com/blog/ai/prompt-caching-breakdown/); [DEV explainer](https://dev.to/rikuq/anthropic-prompt-caching-explained-cachecontrol-markers-the-two-tier-write-premium-and-when-it-25cp) (secondary; check the official pricing page)
- **OpenAI cache pricing**: reported as model-dependent. Older models discount cached reads by about 50% with free writes; sources conflict on newer models. — [IntuitionLabs](https://intuitionlabs.ai/articles/llm-prompt-caching-cost-savings); [Requesty comparison](https://www.requesty.ai/blog/cache-read-price-comparison-across-providers.md) (sources conflict; check the official page)
- **Instructions on demand**: Shopify moved from an ever-growing system prompt ("Death by a Thousand Instructions") to just-in-time instructions returned alongside tool results, "not a token less, not a token more". It names prompt-cache efficiency as one benefit. Tool count also matters: 0–20 tools have clear boundaries, at 20–50 boundaries blur, and at 50+ several tools do the same job. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems)
- **Cursor**: "dynamic context discovery" (loading context on demand) cut total agent tokens by 46.9% in an A/B test for runs that used MCP tools. Cursor also saves the full chat history to a file at summarisation time so details can be recovered later. — [Cursor blog, Jan 2026](https://cursor.com/blog/dynamic-context-discovery) **[vendor A/B]**; [InfoQ](https://www.infoq.com/news/2026/01/cursor-dynamic-context-discovery)
- **Mem0**: a memory layer reports 91% lower p95 latency and over 90% lower token cost than full-context prompting on LoCoMo. — [Mem0 paper, arXiv 2504.19413](https://arxiv.org/abs/2504.19413) **[vendor-authored]**
  - Secondary figures: about 26K vs 1.8K tokens per query, and p95 of 17.12 s vs 1.44 s. — [DEV write-up](https://dev.to/crabtalk/mem0-what-three-memory-scopes-actually-cost-1kpc); [Mem0 guide](https://guide.mem0.ai/faq/memory-layer-slashes-p95-latency) (unverified)
  - The same critique says the savings leave out the cost of the LLM extraction pipeline and compare against an uncompacted baseline. Practitioners report savings closer to 40%. — [DEV write-up](https://dev.to/crabtalk/mem0-what-three-memory-scopes-actually-cost-1kpc)
- **Anthropic context management** **[vendor]**:
  - Memory tool plus context editing improved performance by 39% over baseline; context editing alone by 29%.
  - The memory tool is file-based and client-side, and you control the storage.
  - Tool-result clearing is the "lightest touch" form of compaction. — [Anthropic, Context management](https://claude.com/blog/context-management)
- **Claude Code compaction**:
  - What it keeps and drops: it keeps architectural decisions, unresolved bugs and implementation details, drops redundant tool outputs, and continues with the summary plus the 5 most recently used files. CLAUDE.md is loaded up front; other files are fetched on demand. Sub-agents return 1,000–2,000-token summaries. — [Anthropic Engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
  - When it fires: late 2026 reporting says auto-compact now fires at about 400K tokens by default instead of 1M, configurable via an environment variable. — [The New Stack](https://thenewstack.io/claude-code-400k-autocompact/) (secondary)
- **TTFT targets**: practitioner guidance is under ~1 s for interactive chat with short prompts; multi-second is normal for very long contexts. — [Telnyx/ClickHouse/DEV summaries](https://clickhouse.com/resources/engineering/llm-inference-latency); [DEV](https://dev.to/kunal_d6a8fea2309e1571ee7/llm-latency-benchmarks-2026-6-levers-to-hit-sub-500ms-ttft-386o)
  - AWS recommends treating TTFT as a budget split across pre-inference work (retrieval, context assembly), model first-token time and post-processing. — [AWS Well-Architected Agentic AI lens](https://docs.aws.amazon.com/wellarchitected/latest/agentic-ai-lens/agentperf02-bp04.html)
  - MLPerf's interactive chat test uses a 450 ms p99 TTFT limit; its Llama 2 70B chat test uses 2 s. — [Redis TTFT explainer](https://redis.io/blog/ttft-meaning/) (secondary)
  - Track latency as percentiles, not averages. For reasoning models, measure time to first *visible* output token. — [ClickHouse](https://clickhouse.com/resources/engineering/llm-inference-latency)
- **Shared rate limits**: Notion found that API rate limits are per token, so agents sharing one integration token share one rate-limit pool. It moved to per-user auth. This mirrors per-tenant budgeting. — [Notion blog](https://notion.com/blog/building-shared-memory-for-ai-agents-in-notion)

### Inferences (for this product)
- **Prompt layout, from most to least stable** (put the cache breakpoint after the brand block):
  1. system persona and rules;
  2. tool definitions (fixed set, deterministic serialisation);
  3. brand profile and facts (changes rarely);
  4. rolling summary of older turns;
  5. the last N turns;
  6. the new message.

  Never put "now" timestamps or random IDs in the prefix; pass the date in the user turn.
- **Rough token budget per turn** (my estimate, not sourced):
  - system and tools: 2–4K;
  - brand facts and decisions: 1–3K;
  - summary: 0.5–1K;
  - recent turns: 2–6K;
  - output: 300–800.

  That is about 6–14K input per turn. With cache hits on the first ~5K, effective input cost drops by roughly 40–60%. A 10-turn conversation is roughly 100K input tokens before caching. Measure this on real data rather than trusting the estimate.
- **Cheap model where possible**: use a small model for intent routing, rolling summaries and fact extraction (async, after the reply). Keep the strong model for the reply the owner sees.
- **Degrading under the daily cap**:
  - First, shrink the context: fewer raw turns, more summary.
  - Then switch to the cheaper model for chit-chat.
  - Then, near the cap, refuse expensive actions (new content generation) with a friendly "mai mình làm tiếp" message, while still answering basic questions.
  - Reserve part of the cap for critical flows.
  - Keep the token count in a ledger per brand, locked per brand, recorded once.
- **Latency**: set a TTFT budget of ≤1.5 s p95 for text replies. Keep pre-inference work (DB fetch, assembly) under 200–300 ms, stream the reply, and run memory writes asynchronously after the response.

### Gaps
- I found no authoritative published "typical tokens per turn" or "cost per conversation" for context-assembled support chat. The numbers above are my own estimates.
- I did not retrieve an official primary source for cache latency gains (TTFT reduction) in this pass.
- I found no vendor-neutral data on how per-tenant token caps or graceful degradation work in practice.

## Q4. Case studies: how production assistants manage context and memory, and what failed or worked

### Takeaway
What worked:
- a single agent with a small tool set and instructions loaded only when needed (Shopify);
- a stable, append-only, cache-friendly context with the file system or an external store as memory (Manus, Anthropic, Cursor);
- judges calibrated against human labels, plus simulators (Shopify);
- measured outcomes with critical-fail criteria (Intercom).

What failed:
- ever-growing system prompts;
- too many overlapping tools;
- uncalibrated "vibe" judges;
- reward hacking when the model is trained against LLM judges;
- optimising only for cost or deflection (Klarna's 2025 reversal).

### Cited findings

**Shopify Sidekick** (ICML 2025 talk and blog)
- Recommends staying with a single agent and avoiding multi-agent setups early; a simple single agent handles more than expected.
- Problems it hit: ever-growing prompts and tool overlap above about 20 tools.
- Fixes: just-in-time instructions, GTX sets, calibrated judges (kappa 0.02 → 0.61 against a human 0.69), a merchant simulator, and procedural plus semantic rewards to stop reward hacking. — [Shopify Engineering](https://shopify.engineering/building-production-ready-agentic-systems); [ICML 2025 Expo talk](https://icml.cc/Expo/Conferences/2025/talk%20panel/46781)

**Manus** (Jul 2025)
- Rebuilt its agent framework four times. — [DEV summary](https://dev.to/contextspace_/context-engineering-for-ai-agents-key-lessons-from-manus-1lgb)
- Lessons:
  - KV-cache hit rate as the primary metric;
  - append-only context with deterministic serialisation;
  - mask tools rather than removing them;
  - consistent tool-name prefixes;
  - the file system as unlimited persistent memory, so the active context shrinks without losing information. — [Manus blog](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)

**Anthropic / Claude Code**
- Hybrid context: CLAUDE.md is loaded up front and other material is fetched just in time (glob/grep).
- Compaction keeps decisions and open issues.
- Structured note-taking (to-dos, NOTES.md) outside the context window.
- Sub-agents return compact summaries.
- "Do the simplest thing that works." — [Anthropic Engineering, Sep 2025](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)

**Cursor** (Jan 2026)
- Dynamic context discovery: 46.9% fewer tokens in an A/B test **[vendor]**.
- Full chat history is written to a file at summarisation time so lost details can be recovered. — [Cursor blog](https://cursor.com/blog/dynamic-context-discovery)

**Notion (Lore, 2026)**
- Open-source shared agent memory backed by Notion databases.
- Memory can hurt: it distracts the agent when vague, redundant, stale or out of scope.
- In Notion's analysis, about 55–60% of memories were worth keeping, 15–20% were near-duplicates, and 8–12% were noise that could be inferred anyway. Memory needs periodic maintenance.
- On the hardest tasks, seeded memory recovered about 46% of failures **[vendor]**. — [Notion blog](https://notion.com/blog/building-shared-memory-for-ai-agents-in-notion); [ZenML summary](https://www.zenml.io/llmops-database/building-shared-memory-for-ai-agents-with-notion-backed-persistence)

**Intercom Fin** **[vendor]**
- Reported resolution rates:
  - average 67%, with close to 2M queries resolved per week (Monitors post);
  - a later post says 76%;
  - Anthropic's case study says 51% out of the box. — [Intercom Monitors](https://www.intercom.com/blog/?p=31891); [Intercom outcomes post](https://intercom.com/blog/from-resolutions-to-outcomes-evolving-how-fin-delivers-value); [Anthropic case study](https://www.anthropic.com/customers/intercom)
- Intercom changed the resolution-rate formula so that only conversations where Fin was involved count, which makes numbers from before and after the change not comparable. — [Intercom help center](https://www.intercom.com/help/en/articles/15599377)
- Users argue resolution rate alone can mislead. — [Intercom community](https://community.intercom.com/analyze-fin-93/what-does-your-team-actually-do-with-fin-s-resolution-rate-14050)

**Klarna** (failure and correction)
- In Feb 2024 Klarna claimed its assistant handled 2.3M conversations in 35+ languages, did the work of 700 agents, and cut resolution time from 11 to 2 minutes.
- In May 2025 the CEO said cost had been "a too predominant evaluation factor" and that quality had suffered. Klarna started hiring humans again so customers can always reach a person, describing it as a "dual-track" approach that is still "AI-first". — [Entrepreneur](https://www.entrepreneur.com/business-news/klarna-ceo-reverses-course-by-hiring-more-humans-not-ai/491396); [Fortune](https://dc.fortune.com/2025/05/09/klarna-ai-humans-return-on-investment/); [CX Today](https://www.cxtoday.com/contact-center/klarna-grapples-with-ai-led-customer-service-pivots-to-an-uber-type-of-setup/)

**Vietnam / SEA**
- BizChatAI (Bizfly/VCCorp) is used by F&B chains for table bookings across Website, Fanpage, Zalo and Hotline. — [VnEconomy](https://vneconomy.vn/bizchatai-tro-ly-ao-cho-chuoi-fb-mua-cao-diem.htm) (undated in results; vendor-promotional)
- MISA AMIS AgentWork markets an "AI staff" platform for restaurants and household businesses. — [MISA](https://amis.misa.vn/agentwork/giai-phap-ho-kinh-doanh/nha-hang-quan-an/) **[vendor]**
- Meta piloted Business AI on Messenger in Vietnam, around April 2026. — [VOV World](https://vovworld.vn/news/meta-unveils-ai-business-suite-in-vietnam-to-drive-social-commerce-2426183.vov5)
- Zalo is used by about 85% of Vietnamese people. — [VietnamNet](https://vietnamnet.vn/en/zalo-used-by-85-of-vietnamese-surpassing-global-apps-2406688.html)
- None of these publish engineering or eval details about memory.

### Inferences (for this product)
- Copy Shopify's core loop:
  1. sample real (or seeded) owner conversations;
  2. label them with 2–3 people;
  3. calibrate narrow judges against those labels;
  4. run the simulator before each prompt or model change.
- Copy Manus and Anthropic on context: an append-only, cache-friendly prefix; brand facts and decisions in a structured store (the brand "memory file"); compaction that explicitly keeps decisions, plans and open items.
- Copy Notion's warning: memory needs pruning and versioning. Stale facts are worse than no facts, so give each fact a replaced-by link and a last-confirmed date.
- Klarna's lesson for a marketing-team product: measure quality (owner acceptance of plans and posts, corrections per plan), not only cost or the number of automated actions. Always leave a path to a human or to an editable plan.
- Shopify's reward-hacking list also applies to prompt-tuning against judges. Watch for "opt-out" replies (the assistant politely refuses or asks too many questions to avoid errors) inflating hallucination-free scores. Track helpfulness or task success alongside the abstention metrics.

### Gaps
- I found no first-party engineering write-up from Duolingo on conversational memory or eval in 2025–2026.
- Intercom has not published Fin's internal eval pipeline; only product-level metrics and scorecard features are public.
- I found no Vietnamese or SEA SME chat product that publishes memory or eval methods, error rates or cost per conversation.
