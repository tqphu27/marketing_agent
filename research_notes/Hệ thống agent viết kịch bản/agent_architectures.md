# Agent Architectures for Marketing Content Plans, Short-Video Scripts and Captions

Scope: which orchestration patterns work for multi-step creative/marketing generation, with evidence and trade-offs (quality, cost, latency, controllability, testability), applied to a SaaS backend (NestJS + Postgres job queue) producing weekly content plans and short-video scripts. Research date: 2026-12-11. All web sources fetched or searched this session unless noted.

## 1. Fixed workflows vs autonomous agents: what do the vendor guides recommend, and when?

### Takeaway
Anthropic, OpenAI and LangChain agree. Use deterministic, code-orchestrated workflows (chaining, routing, parallelization, evaluator loops) when the steps are known in advance. Reserve autonomous agents for open-ended tasks whose steps can't be predicted. A weekly content plan → per-post script → caption pipeline has known steps, so it fits a workflow, with at most one bounded evaluator-optimizer loop.

### Cited Findings
- Anthropic defines **workflows** as "LLMs and tools orchestrated through predefined code paths" and **agents** as systems where "LLMs dynamically direct their own processes and tool usage." — [Anthropic, Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- Anthropic's core advice is to use the simplest solution that works and add complexity only when it measurably improves outcomes. It recommends starting with LLM APIs directly, because frameworks "can obscure prompts and responses" and "incorrect assumptions about what's under the hood are a common source of customer error." — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Prompt chaining:** fixed sequential subtasks with programmatic "gates" between steps. It trades latency for accuracy. Anthropic's own examples are content tasks: "write marketing copy, then translate it" and "write an outline, check it against criteria, then draft the document." — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Routing:** classify the input and send it to a specialized prompt or model. The example given is sending easy questions to a small model (Haiku 4.5) and hard ones to a larger model (Sonnet 4.5). — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Parallelization:** comes in two forms. *Sectioning* splits work into independent subtasks; *voting* runs the same task several times. Guardrail screening by a separate model is one listed use. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Orchestrator-workers:** a central LLM decomposes the task at runtime. Use it when "subtasks can't be predicted in advance." — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Evaluator-optimizer:** a generator and an evaluator loop together. Use it when there are clear evaluation criteria and iteration adds measurable value. Literary translation is the example. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- **Autonomous agents:** suited to open-ended problems where the number of steps can't be hardcoded. Anthropic warns that autonomy brings "higher costs, and the potential for compounding errors" and recommends sandbox testing and guardrails. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- OpenAI Agents SDK docs: orchestrating via code "makes tasks more deterministic and predictable, in terms of speed, cost and performance." Orchestrating via LLM suits tasks that are "open-ended" where you "want to rely on the intelligence of an LLM." The code-side patterns it lists are structured outputs for routing, chaining, looping until an evaluator passes, and running agents in parallel. The two styles can be mixed. — [OpenAI Agents SDK: Orchestrating multiple agents](https://openai.github.io/openai-agents-python/multi_agent/)
- LangGraph documents the same taxonomy: workflows have "predetermined code paths", while agents choose their own steps. Documented patterns are prompt chaining, parallelization, routing, orchestrator-worker (via the `Send` API), evaluator-optimizer, and tool-calling agents. Persistence, streaming, human-in-the-loop interrupts and LangSmith tracing are listed as production features. — [LangGraph docs: Workflows and agents](https://docs.langchain.com/oss/python/langgraph/workflows-agents)
- OpenAI's "A practical guide to building agents" (PDF, 34 pages, created 2025-04-07) was fetched, but its text could not be extracted. Its specific recommendations are not cited here (see Gaps). — [OpenAI PDF](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)

### Inferences
- A weekly plan → N scripts → captions job maps onto the patterns like this:
  - prompt chaining (brief → plan → scripts → captions), with schema-validation gates between steps;
  - parallelization/sectioning (one job per post, fanned out on the Postgres queue);
  - routing (per platform or format template, and cheap vs strong model);
  - an optional evaluator-optimizer pass with a hard iteration cap.
- None of this needs an autonomous agent loop. Autonomy is only justified for open-ended sub-steps such as trend research with web or search tools.
- Code orchestration makes each step a unit-testable function with fixed inputs and outputs. That is a testability advantage the vendors attribute to determinism, and it fits a job queue: each step is an idempotent job row with persisted intermediate artifacts.
- LangGraph's persistence and interrupts duplicate what a Postgres job queue already provides in a NestJS stack. Anthropic's "start with the API directly" advice supports skipping a framework.

### Gaps
- The text of OpenAI's practical-guide PDF could not be extracted. Its often-quoted advice ("maximize a single agent first", manager vs decentralized patterns, prototype with the most capable model and then swap in smaller ones) is unverified this session.
- I found no vendor document that benchmarks workflow vs agent on marketing-content tasks specifically.

## 2. Hierarchical / plan-then-write generation for long or structured creative output

### Takeaway
Outline-first (hierarchical) generation is the best-evidenced pattern for coherent long-form creative output. Re3 and DOC report double-digit absolute gains in human-judged coherence and relevance over direct generation. Dramatron shows that hierarchical prompt chaining (title → characters → beats → locations → dialogue) is usable by professional writers. This maps directly onto plan → post brief → script → caption.

### Cited Findings
- **Dramatron (DeepMind, arXiv 2209.14958):** applies LMs hierarchically to write theatre scripts and screenplays. It argues that current LMs "lack long-range semantic coherence," and builds structural context through prompt chaining. Outputs are title, characters, story beats, location descriptions, then dialogue. — [arXiv 2209.14958](https://arxiv.org/abs/2209.14958)
- Dramatron was evaluated in a co-writing study with **15 theatre and film professionals** plus open-ended interviews, with independent reviewers of staged works. The results are **qualitative, with no numeric quality gains**. Ethical concerns such as plagiarism and bias were also raised. — [arXiv 2209.14958](https://arxiv.org/abs/2209.14958)
- **Re3 (Recursive Reprompting and Revision, arXiv 2210.06774)** works in four stages:
  - Plan: build a structured plan from the premise.
  - Draft: generate passages, re-injecting plan and story-state context into each prompt.
  - Rerank: rank continuations for plot coherence and premise relevance.
  - Edit: fix factual consistency.
  — [arXiv 2210.06774](https://arxiv.org/abs/2210.06774)
- Against same-length stories generated directly by the same base model, human evaluators judged Re3 **+14% absolute** for a coherent overarching plot and **+20% absolute** for premise relevance. — [arXiv 2210.06774](https://arxiv.org/abs/2210.06774)
- **DOC (Detailed Outline Control, arXiv 2212.10077)** has two parts. A detailed hierarchical outliner "moves more of the creative work into the planning stage," and a detailed controller keeps passages faithful to the outline. Against Re3, humans judged it **+22.5% plot coherence, +28.2% outline relevance, +20.7% interestingness** (absolute). Humans also found it "much more controllable" in interactive generation. — [arXiv 2212.10077](https://arxiv.org/abs/2212.10077)
- Anthropic lists "write an outline, check it against criteria, then draft" as a canonical prompt-chaining use case. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)

### Inferences
- The gains compound: Re3 beats direct generation, and DOC beats Re3. More planning detail gives more coherence and more controllability. For a weekly plan, have the planner emit structured per-post briefs (pillar, hook angle, CTA, format, target platform, key claims) before any script is written. Script generation then becomes slot-filling against a detailed brief, which is the DOC idea at small scale.
- These papers target multi-thousand-word stories (GPT-3-era models). Short videos (15–90 s scripts) are much shorter, so the coherence gains *within* a script will likely be smaller. The plan level is where outline-first matters most: cross-post consistency, no repetition across a week, coverage of content pillars.
- The plan also serves as the human-approval checkpoint: approve the plan cheaply, then spend tokens on scripts. This improves controllability and cuts wasted generation.

### Gaps
- I found no 2024–2026 study quantifying outline-first gains for *short-form marketing* scripts or captions, or with current frontier models. The Re3 and DOC numbers come from 2022-era models and long fiction.
- The hierarchical story generation work (Fan et al., 2018) was not fetched this session.

## 3. Writer/critic, reflection and self-refine: quality gains vs cost, and failure modes

### Takeaway
Self-critique loops reliably help on *style/preference* tasks like dialogue, rewriting and appropriateness (Self-Refine reports about +20% absolute averaged over 7 tasks). They are unreliable for *correctness* judgments without external signals: intrinsic self-correction can make reasoning worse. LLM judges also show self-preference bias. For marketing content, use a critic with an explicit rubric, ideally a different model or deterministic checks, with capped iterations.

### Cited Findings
- **Self-Refine (arXiv 2303.17651):** the same LLM generates, gives feedback and refines, with no training. It was tested on **7 tasks** from dialog response to math reasoning, using GPT-3.5, ChatGPT and GPT-4. It reports **about 20% absolute improvement on average**, and humans and automatic metrics preferred its outputs over single-pass generation. — [arXiv 2303.17651](https://arxiv.org/abs/2303.17651)
- **Reflexion (arXiv 2303.11366):** "verbal reinforcement". After task feedback, the agent writes a reflection and stores it in an episodic memory buffer for the next attempt. It reports **91% pass@1 on HumanEval vs 80% for GPT-4**. Feedback can be scalar or free-form, external or self-simulated. — [arXiv 2303.11366](https://arxiv.org/abs/2303.11366)
- **"Large Language Models Cannot Self-Correct Reasoning Yet" (Huang et al., ICLR 2024, arXiv 2310.01798):** with *intrinsic* self-correction (no external feedback), performance often drops. The main weakness is judging whether an answer is correct, and models sometimes turn correct answers into wrong ones. The authors recommend external feedback (humans, tools, data). Self-correction can help on style/appropriateness tasks; the negative result is specific to reasoning. — [arXiv 2310.01798](https://arxiv.org/abs/2310.01798) (summary via search results)
- **Self-preference bias:** LLM evaluators recognize and favor their own generations, and self-preference correlates roughly linearly with self-recognition. Humans rated the self- and other-generated texts as equal quality. — [Panickssery, Bowman, Feng 2024, arXiv 2404.13076](https://arxiv.org/abs/2404.13076v1)
- Follow-up work finds self-preference is harmful when the judge's own answer is wrong, and that long chain-of-thought before the verdict reduces it. — [arXiv 2504.03846](https://arxiv.org/html/2504.03846v3)
- A 2026 paper argues that evaluator uncertainty inflates measured self-preference (about 89.6% artifact on average). The size of the bias is therefore contested. — [arXiv 2601.22548](https://arxiv.org/pdf/2601.22548v3) (search-snippet level; not fully verified)
- Anthropic's evaluator-optimizer guidance: use it only with "clear evaluation criteria" and when iteration demonstrably adds value. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- Anthropic's production eval experience:
  - The most consistent setup, and the best match to human judgment, was a single LLM-judge call with a rubric that outputs a 0.0–1.0 score plus pass/fail.
  - About 20 real queries were enough to detect large effects early.
  - Human testing still caught issues automation missed.
  — [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)

### Inferences
- For marketing scripts, run a critic pass with a concrete rubric: hook in the first 3 s, length within platform limits, brand-voice rules, CTA present, banned claims absent, no duplication with other posts this week. This matches the "clear criteria" condition.
- Move as many criteria as possible to **deterministic checks** in code (character and word counts, hashtag limits, banned-word lists, schema validity, duration estimates). That is the "external feedback" Huang et al. say is needed, and it is cheap and unit-testable.
- To reduce self-preference, use a different model family or a fresh-context critic, and have it reason before scoring.
- Cap refinement at 1–2 rounds and keep the original. Pick the best version by rubric score, not "latest wins", so over-editing (blandness, drift from brand voice) can't silently degrade output. Each round multiplies the cost of that step by about 2x (critique + rewrite).
- Reflexion-style memory adapts naturally to SaaS: store per-tenant "lessons" from human edits and rejections, plus engagement data, and inject them into future prompts. That is external feedback, which the literature favors over intrinsic self-critique.

### Gaps
- No source quantified "over-editing" or critic sycophancy specifically for marketing copy.
- No source fetched this session gives cost-per-quality-point for Self-Refine.
- Constitutional AI-style critique (Bai et al., 2022) was not fetched this session.

## 4. Multi-agent vs single agent with tools for content production

### Takeaway
The evidence is mixed and depends on the task. Multi-agent systems win on breadth-first, highly parallel tasks like research: Anthropic reports +90.2%, at about 15x the tokens of chat. They hurt on tasks needing shared context and consistent implicit decisions (Cognition). Academic analysis finds MAS gains over single agents "often minimal." Content production needs one consistent voice, so prefer a single-context pipeline and parallelize only truly independent units.

### Cited Findings
- Anthropic's research system, an Opus 4 lead agent with Sonnet 4 subagents, beat single-agent Opus 4 by **90.2%** on an internal research eval. Parallel subagents cut research time by up to 90%. — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- On cost, agents use about **4x** the tokens of chat and multi-agent systems about **15x**. They are only viable for high-value tasks. On BrowseComp, token usage alone explained 80% of performance variance. — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- Anthropic says multi-agent systems are a poor fit for tasks needing shared context or many inter-agent dependencies, for most coding, and for real-time coordination. They fit heavy parallelization, information beyond one context window, and many tools. — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Cognition, "Don't Build Multi-Agents" (Walden Yan, 2025-06-12)** gives two principles: "Share context, and share full agent traces" and "Actions carry implicit decisions, and conflicting decisions carry bad results." In its Flappy Bird example, parallel subagents produced stylistically inconsistent pieces (a Mario-style background and a mismatched bird). It recommends single-threaded linear agents, plus history compression for long tasks. — [Cognition](https://cognition.com/blog/dont-build-multi-agents)
- **MAST, "Why Do Multi-Agent LLM Systems Fail?" (arXiv 2503.13657)** annotated 1,600+ traces across 7 MAS frameworks. It finds 14 failure modes in 3 categories (system design, inter-agent misalignment, task verification) and says MAS gains on benchmarks are "often minimal." — [arXiv 2503.13657](https://arxiv.org/abs/2503.13657)
- Practitioner pipelines for social video mostly use staged pipelines with structured JSON outputs and human approval gates, not agent swarms:
  - HubSpot Media: Claude picks clip moments and a producer approves each of 55 clips from one pillar video.
  - Other practitioners use "batch by stage, not by episode" and grounding in a "facts bank."
  — [Descript on HubSpot Media](https://www.descript.com/blog/article/ai-video-workflow-hubspot-media); [Peerlist project](https://peerlist.io/shrivasporas/project/autonomous-content-automation-engine); [Mintlify content-pipeline doc](https://www.mintlify.com/Greg-LeDall/pulse-content/concepts/content-pipeline) (anecdotal, self-reported)

### Inferences
- Brand voice and cross-post consistency are exactly the "implicit decisions" Cognition warns about. If you fan out per-post script generation, pass every worker the *same* full context: brand profile, the approved weekly plan, and sibling post briefs. Don't hand workers bare task strings.
- Parallel fan-out per post is low-risk once the plan has fixed the shared decisions, because the posts are then truly independent. This is parallelization/sectioning, not a multi-agent conversation.
- "Role-play" multi-agent setups (strategist agent ↔ copywriter agent ↔ editor agent chatting) have no supporting evidence for marketing quality here, and they multiply tokens. Implement roles as sequential prompts in a chain.

### Gaps
- I found no controlled study comparing multi-agent and single-agent systems on marketing or creative-writing quality specifically.
- The MAST abstract does not give per-category failure shares.

## 5. Structured output (JSON schema, slot filling) and constrained decoding

### Takeaway
Use native schema-constrained decoding for plans and scripts. OpenAI reports 100% schema adherence with strict Structured Outputs, against under 40% for an older model with prompting alone. Strict formats can degrade reasoning, so for creative or reasoning-heavy steps let the model think or write freely first, or keep the schema loose, then format.

### Cited Findings
- OpenAI Structured Outputs (2024-08-06): gpt-4o-2024-08-06 with strict mode scored **100%** on complex JSON-schema following, against **under 40%** for gpt-4-0613. The model alone (without constrained decoding) reached 93%. — [OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- Mechanism: the JSON Schema is compiled to a context-free grammar, which is cached, and tokens that would be invalid next are masked at each step. — [OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- Limitations:
  - The first request with a new schema adds latency (under 10 s typically, up to a minute for complex schemas).
  - Only a subset of JSON Schema is supported.
  - Output can still break when it hits `max_tokens`.
  - Value-level errors are still possible.
  - Refusals come back in a separate field.
  - Strict mode is not compatible with parallel function calls.
  — [OpenAI](https://openai.com/index/introducing-structured-outputs-in-the-api/)
- **"Let Me Speak Freely?" (arXiv 2408.02442):** reports a "significant decline in LLMs reasoning abilities under format restrictions" (JSON/XML), with larger drops under stricter constraints. — [arXiv 2408.02442](https://arxiv.org/abs/2408.02442)
- OpenAI's Agents SDK lists structured outputs as the mechanism for code-based routing between steps. — [OpenAI Agents SDK](https://openai.github.io/openai-agents-python/multi_agent/)
- Practitioner pipelines constrain the LLM to JSON with hook and paced-script fields. — [Peerlist project](https://peerlist.io/shrivasporas/project/autonomous-content-automation-engine) (anecdotal)

### Inferences
- Define versioned schemas, for example:
  - `WeeklyPlan{posts[]: {date, platform, pillar, format, hook_angle, cta, key_points[]}}`
  - `VideoScript{hook, beats[]: {t_start, t_end, voiceover, on_screen_text, b_roll}, cta, caption, hashtags[]}`
  Validate them in NestJS (class-validator or zod) as the "gate" between chain steps. A schema failure triggers a retry job, not a pipeline failure.
- Include a free-text `rationale` or `notes` field *before* content fields in the schema, or run a two-step "draft freely → extract to schema" pass, to soften the format-restriction penalty on creative quality.
- Schemas also make the pipeline testable: snapshot-test schema shape, property-test deterministic validators, and run rubric evals on field-level content.

### Gaps
- Anthropic's equivalent structured-output or strict tool-use guarantees were not fetched this session.
- The full "Let Me Speak Freely?" paper was not read, so its classification results and mitigation recommendations are unverified. Its results have also been disputed in community follow-ups, which I did not verify.

## 6. Model routing and cost control: cheap vs strong models, cascades, caching, batch

### Takeaway
Big savings are documented: FrugalGPT reports up to 98% cost reduction at GPT-4 quality, RouteLLM over 2x. Prompt caching bills cached input at 0.1x the base price (or lower on newer models), and the discounts stack with the Batch API. A weekly, non-interactive content job is an ideal batch-plus-cache workload. Use a strong model for planning and judging, and cheaper models for formatting, captions and hashtag variants.

### Cited Findings
- **FrugalGPT (arXiv 2305.05176)** combines prompt adaptation, LLM approximation and an LLM cascade. It can match GPT-4 performance at **up to 98% lower cost**, or improve accuracy over GPT-4 by 4% at the same cost. — [arXiv 2305.05176](https://arxiv.org/abs/2305.05176)
- **RouteLLM (arXiv 2406.18665)** trains routers on human preference data to choose between a strong and a weak model. It cuts cost "by over 2 times in certain cases" without hurting quality, and the routers generalize when the model pair is swapped. — [arXiv 2406.18665](https://arxiv.org/abs/2406.18665)
- Anthropic recommends routing easy queries to Haiku-class and hard ones to Sonnet-class models. — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- In Anthropic's multi-agent research system, a strong lead model (Opus 4) orchestrates and cheaper subagents (Sonnet 4) do the work. — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Anthropic prompt caching (current docs, Dec 2026):**
  - Pricing: 5-minute cache writes cost **1.25x** base input, 1-hour writes **2x**. Cache reads cost **0.1x** by default, **0.05x** for Opus 5.5 / Sonnet 5.5, and 0.025x for some newer models.
  - Minimum cacheable length: 512 tokens on current models, up to 4,096 on older ones such as Haiku 4.5.
  - Limits and behavior: up to 4 breakpoints. The default TTL is 5 minutes and is refreshed on each use.
  - Multipliers **stack with the Batch API discount**, and cache hits are not deducted against rate limits.
  — [Claude docs: Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- Practitioner pattern: "batch by stage, not by episode" (write all scripts, then all prompts, then all renders). — [DEV Community / RAXXO Studios, via search](https://dev.to/raxxostudios/how-to-automate-your-social-media-content-pipeline-with-ai-ma7) (anecdotal)

### Inferences
- Put the large, stable prefix first so every per-post call in a tenant's weekly run hits the cache: system prompt, brand profile, voice guide, examples, and the approved weekly plan. With reads at 0.05–0.1x, repeated-prefix input cost drops by roughly 90–95% after the first write.
- Weekly plan generation is not latency-sensitive. Submit per-post script jobs through the Batch API from the Postgres queue worker, then poll and collect, and combine this with caching. Keep synchronous calls for interactive "regenerate this post" requests.
- Model tiering per step:
  - strong model for the weekly plan and the rubric judge;
  - mid-tier model for scripts;
  - small model for captions, hashtags and platform variants, and for deterministic-check retries.
  A cascade (try the cheap model, escalate when validators or judge scores fail) is a FrugalGPT-style approach that the deterministic gates already enable.
- Log tokens, cache hits and cost per step per tenant in Postgres to enforce per-plan budgets. Anthropic's finding that tokens explain most performance variance means spend must be capped explicitly.

### Gaps
- The exact Batch API discount (commonly 50% at Anthropic and OpenAI) and OpenAI's automatic prompt-caching discount were not verified this session. Only the fact that Anthropic's discounts stack with batch was confirmed.
- RouteLLM's per-benchmark numbers (for example on MT-Bench) were not verified from the abstract.
- I found no published cost-savings case study from a company shipping marketing-content generation.
- DSPy (automatic prompt and program optimization) was not researched this session due to the tool-call budget.
