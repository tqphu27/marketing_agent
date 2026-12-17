# Conversation memory strategies for LLM chat assistants in production (2025–2026)

Context for the reader: the target system is a multi-tenant SaaS (Postgres + NestJS). Each tenant is a small Vietnamese F&B restaurant chatting with an "AI marketing team". Messages already live in `chat_messages`. The system must work with Claude, GPT and Gemini. Most of what counts as "memory" is structured business data already in the DB (brand, menu, posts, plans).

## Q1. Short-term strategies: full history, sliding window, rolling summarization, server-side compaction

### Takeaway
All three main vendors and frameworks recommend the same hybrid: keep the most recent turns word for word and replace older turns with a structured summary, plus a separate durable store for facts that must survive summarization. Trimming is cheapest but causes "amnesia". Summarization keeps more but risks drift, error compounding and extra cost. Anthropic now offers server-side compaction, but only in beta and only for Claude, so a provider-agnostic app needs its own summarizer.

### Cited Findings
- Anthropic (Sep 29, 2025) describes "context rot": recall falls as the context fills, on every model. It says to treat context as a finite resource with diminishing returns and to aim for the smallest set of high-signal tokens. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Anthropic calls compaction "the first lever in context engineering": summarize near the limit and restart from the summary. Claude Code keeps decisions, unresolved bugs and implementation details, drops redundant tool output, and keeps the 5 most recently used files. Tune the compaction prompt for recall first, then precision, because over-aggressive compaction loses context that matters later. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Anthropic says tool-result clearing is the "safest, lightest-touch" form of compaction. Structured note-taking (NOTES.md, to-do lists) suits iterative work. Sub-agents return condensed summaries of about 1,000–2,000 tokens. — [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Claude API compaction (docs current as of late 2026) comes in two kinds:
  - **On demand**: beta header `compact-2026-09-04`, top-level `compaction` parameter. It can keep recent turns verbatim and can run in the background. Anthropic recommends it "wherever it is available".
  - **At a token threshold**: the API compacts when input reaches a trigger you set, and you can pause after compaction to reinsert recent turns.
  - Both are beta. The alternative is "your own summarizer", which works with any provider. — [Claude docs, Compaction overview](https://platform.claude.com/docs/en/build-with-claude/compaction)
- The Claude docs suggest compaction plus a memory tool for long-running agents: compaction keeps the active context small, and memory "preserves the information that must survive summarization". — [Claude docs, Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- OpenAI Agents SDK cookbook (undated, marked archived) gives two patterns:
  - **`TrimmingSession`**: keeps the last N complete turns. A turn is a user message plus everything up to the next user message. Default `max_turns`=8; the example uses 3.
  - **`SummarizingSession`**: once `context_limit` user turns is exceeded (example 4), older turns become a synthetic "Summarize the conversation so far" user/assistant pair, and the last `keep_last_n_turns` (example 2) stay verbatim. — [OpenAI Cookbook, Session memory](https://developers.openai.com/cookbook/examples/agents_sdk/session_memory)
- OpenAI's summary prompt is structured: sections such as status, identifiers, timeline and next step, at most 200 words, verb-first bullets. It tells the model to:
  - resolve contradictions with "latest wins"
  - mark uncertain facts "UNVERIFIED"
  - mark replaced facts "Superseded:"
  - quote identifiers exactly and invent nothing

  The summarizer output cap is 400 tokens and tool output is trimmed to 600 characters. — [OpenAI Cookbook, Session memory](https://developers.openai.com/cookbook/examples/agents_sdk/session_memory)
- OpenAI's tradeoff list:
  - **Trimming**: lowest cost and latency, simplest logs; but abrupt loss of long-range constraints, IDs and decisions ("amnesia").
  - **Summarization**: better recall; but loss or bias, added latency and cost per refresh, and compounding errors where one bad fact "poisons" later turns. Summary prompts and outputs must be logged for audit. — [OpenAI Cookbook, Session memory](https://developers.openai.com/cookbook/examples/agents_sdk/session_memory)
- OpenAI's personalization cookbook re-injects session-scoped memory notes into the system prompt when trimming happens, and takes notes only from explicit user messages. — [OpenAI Cookbook, Context personalization](https://developers.openai.com/cookbook/examples/agents_sdk/context_personalization) (the re-injection detail came from search snippets and mirrors, not a full read)
- OpenAI Agents SDK sessions persist history across runs, with SQLAlchemy-backed and encrypted session options. — [OpenAI Agents SDK docs, Sessions](https://openai.github.io/openai-agents-python/sessions/) (from search snippet)
- LangGraph keeps short-term memory as thread state persisted by checkpointers. It notes that long histories exceed the window, perform worse and cost more, so applications trim or forget stale messages. — [LangGraph memory docs](https://docs.langchain.com/oss/python/langgraph/memory)
- Full context is not always worse on accuracy, only on cost and latency:
  - On LoCoMo (conversations of about 26k tokens), full-context scored 72.9% J, above every memory system Mem0 tested, but at a p95 latency of 17.1 s. — [Mem0 paper](https://arxiv.org/html/2504.19413)
  - On LongMemEval (about 115k tokens), full-context gpt-4o scored 60.2% vs Zep 71.2%, at 28.9 s vs 2.58 s. — [Zep paper](https://arxiv.org/html/2501.13956)

### Inferences
- For short restaurant chats, full history is probably fine for most conversations. A hybrid should start only past a token budget: for example, keep the last ~6–10 turns verbatim plus a rolling structured summary stored in Postgres, recomputed in the background. This is an inference from the OpenAI and Anthropic patterns, not a published threshold.
- Because the system is provider-agnostic, "your own summarizer" is the portable path. Claude's server-side compaction is beta and Claude-only.
- Vietnamese-specific summary rules should be added to the prompt: keep dishes, prices (integer VND), dates and promotions verbatim, and mark replaced facts.

### Gaps
- No vendor publishes a universal "N turns" threshold. The example values (3, 8, 2/4) are illustrative only.
- I did not read the Gemini or Google ADK short-term session-compaction docs.
- I did not read the detailed Claude threshold-compaction defaults (trigger minimums, pricing).

## Q2. Long-term memory types and lifecycle (extraction, update, dedup, expiry, confirmation, conflicts)

### Takeaway
The field uses a common taxonomy: semantic (facts and profile), episodic (past interactions or examples) and procedural (instructions refined by feedback). Production pipelines follow one shape: extract candidate facts with an LLM, compare them against similar existing memories, then add, update, delete, invalidate or skip. Newer data wins, and some systems invalidate old facts rather than delete them to keep history. User control comes from explicit "saved" memories plus a settings UI. Expiry is mostly left to the developer.

### Cited Findings
- **Taxonomy (LangGraph).**
  - Semantic: facts about users or concepts.
  - Episodic: past experiences, often stored as few-shot examples.
  - Procedural: agent instructions, refined by reflection or meta-prompting. — [LangGraph memory docs](https://docs.langchain.com/oss/python/langgraph/memory)
- **Profile vs collection (LangGraph).**
  - Profile: one JSON document, easy to read, but updates become error-prone as it grows.
  - Collection: many narrow items, higher recall, but harder to update and delete. — [LangGraph memory docs](https://docs.langchain.com/oss/python/langgraph/memory)
- **When to write (LangGraph).**
  - Hot path: immediate and transparent, but adds latency and splits the agent's attention. ChatGPT's save-memory tool is the example.
  - Background: no added latency, but you must decide when to trigger it. — [LangGraph memory docs](https://docs.langchain.com/oss/python/langgraph/memory)
- **Mem0 pipeline.**
  - Extraction uses the conversation summary, the last m=10 messages and the new message pair.
  - Update retrieves the top s=10 similar memories by embedding, and an LLM chooses ADD, UPDATE, DELETE (contradicted) or NOOP.
  - The graph variant marks conflicting relations invalid instead of deleting them. — [Mem0 paper, arXiv 2504.19413](https://arxiv.org/html/2504.19413)
- **Graphiti/Zep.**
  - A bi-temporal model: event time (t_valid, t_invalid) and transaction time (t′_created, t′_expired).
  - An LLM compares new edges with related ones. On a contradiction it sets the old edge's t_invalid to the new edge's t_valid ("new information takes priority").
  - Entity deduplication uses embeddings plus full-text search, then an LLM decides. Fact deduplication is limited to edges between the same entity pair. — [Zep paper](https://arxiv.org/html/2501.13956)
- **Google Vertex AI Memory Bank.**
  - Extraction keeps only information that matches configured "memory topics" (managed or custom, with few-shot examples).
  - Consolidation updates or deletes memories in the same scope; metadata merge strategies such as REQUIRE_EXACT_MATCH are available.
  - Revisions store both the raw extraction and the consolidated fact. Generation is asynchronous. — [Google Cloud, Memory Bank overview](https://docs.cloud.google.com/agent-builder/agent-engine/memory-bank/overview); [Generate memories](https://docs.cloud.google.com/agent-builder/agent-engine/memory-bank/generate-memories) (from search snippets)
- **User control in ChatGPT.**
  - "Saved memories" are things the user explicitly asked it to remember. They stay until deleted and are always considered.
  - "Reference chat history" draws on past chats and changes over time.
  - Turning chat history off schedules derived information for deletion within 30 days.
  - A deleted memory has two sources (the memory and the original chat). — [OpenAI Help, Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq); [How does reference saved memories work](https://help.openai.com/en/articles/11146739-how-does-reference-saved-memories-work) (from search snippets)
- The Claude memory tool docs tell developers to:
  - strip sensitive data before writing
  - cap file sizes and the size of `view` output
  - periodically delete memory files not accessed in a long time
  - validate paths against traversal — [Claude docs, Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- OpenAI's summary prompt handles conflicts with "latest wins", "Superseded:" markers and "UNVERIFIED" flags. — [OpenAI Cookbook, Session memory](https://developers.openai.com/cookbook/examples/agents_sdk/session_memory)
- Letta warns that setting a block `value` replaces the whole block, so with concurrent writers the last write wins. It recommends read-only blocks for shared policy data. — [Letta docs, Memory blocks](https://docs.letta.com/guides/agents/memory-blocks)

### Inferences
- For this product, the best update semantics come from invalidate-with-timestamps (Graphiti) or "Superseded" (OpenAI), rather than hard delete. Restaurant facts change often (prices, opening hours, promotions), and the history is useful.
- Confirmation by the user maps well onto ChatGPT's saved-memory model: show extracted facts as cards the owner can accept or edit, and only treat accepted facts as authoritative.

### Gaps
- I found no primary source that quantifies drift or error rates from automatic memory extraction in production.
- No published standard exists for TTL or expiry periods.

## Q3. Frameworks: architecture, published results, Postgres self-hosting

### Takeaway
Mem0 (vector store plus optional graph), Zep/Graphiti (temporal knowledge graph), Letta (in-context memory blocks plus archival store), LangGraph/LangMem (JSON store with namespaces), the Claude memory tool (client-side files you implement), ChatGPT memory (consumer product, no API) and Google Memory Bank (managed). For a Postgres-only stack, these fit without a graph DB:
- Mem0 with pgvector
- the LangGraph PostgresStore
- the Claude memory tool backed by DB rows

Graphiti requires a graph database.

### Cited Findings
- **Mem0** (Apr 28, 2025; vendor-authored).
  - LoCoMo J scores:

    | System | J score |
    |---|---|
    | Full-context | 72.90% |
    | Mem0g | 68.44% |
    | Mem0 | 66.88% |
    | Zep | 65.99% |
    | Best RAG | 60.97% |
    | LangMem | 58.10% |
    | OpenAI memory | 52.90% |
    | A-Mem | 48.38% |

  - p95 latency: Mem0 1.44 s, full-context 17.1 s, LangMem 60.4 s.
  - Tokens per retrieval: Mem0 1,764 vs full-context 26,031.
  - Headline claims: 91% lower p95 latency and >90% token savings vs full context. — [Mem0 paper](https://arxiv.org/html/2504.19413); [arXiv abstract](https://arxiv.org/abs/2504.19413)
- **Mem0 self-hosting.** It supports Postgres through the `pgvector` provider (`CREATE EXTENSION vector`), including Neon. The graph variant uses Neo4j, and a FalkorDB plugin exists. — [Mem0 docs, pgvector](https://docs.mem0.ai/components/vectordbs/dbs/pgvector); [Mem0 paper](https://arxiv.org/html/2504.19413); [FalkorDB docs](https://docs.falkordb.com/agentic-memory/mem0)
- **Zep/Graphiti** (Jan 20, 2025; vendor-authored).
  - Three subgraphs: episodes (raw, lossless), semantic entities and edges, and communities (built by label propagation).
  - Hybrid retrieval: cosine similarity, BM25 and BFS, with rerankers (RRF, MMR, cross-encoder).
  - DMR: 94.8% vs MemGPT 93.4%.
  - LongMemEval with gpt-4o: 71.2% vs 60.2% for full context, with 1.6k vs 115k context tokens.
  - Weaker than full context on single-session-assistant questions (−17.7% with gpt-4o), and on knowledge-update questions with gpt-4o-mini.
  - The backend is implied to be Neo4j (Lucene, Cypher). — [Zep paper](https://arxiv.org/html/2501.13956); [arXiv abstract](https://arxiv.org/abs/2501.13956)
- **Letta (formerly MemGPT).**
  - Memory blocks have a label, a description (which guides reads and writes), a value and a character limit.
  - Blocks are pinned in context. They can be read-only and shared across agents.
  - Archival memory is a separate store, linked from the docs but not read here. — [Letta docs, Memory blocks](https://docs.letta.com/guides/agents/memory-blocks)
- **LangGraph store.**
  - JSON documents organized by namespace and key, with content filters and embedding search. — [LangGraph memory docs](https://docs.langchain.com/oss/python/langgraph/memory)
  - A Postgres-backed store with optional pgvector search exists (`langgraph.store.postgres`), separate from the checkpointer package. — [LangChain reference, PostgresStore](https://reference.langchain.com/python/langgraph.store.postgres/)
  - Note: LangGraph is Python/JS. A NestJS app could use the JS version, but it pulls in the LangChain stack.
- **Claude memory tool.**
  - Tool type `memory_20250818`, now stable on all models, needs no beta header, eligible for zero data retention (ZDR) and HIPAA.
  - Client-side: Claude issues `view`, `create`, `str_replace`, `insert`, `delete` and `rename` on `/memories`, and your handler maps them onto any storage, including database rows.
  - The API automatically adds a system instruction to view memory first and to "assume interruption".
  - It is Claude-specific, though the file-command design can be reproduced as ordinary tools for other providers. — [Claude docs, Memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- **ChatGPT memory.**
  - A consumer feature with two parts: saved memories (an explicit list) and chat-history reference (derived insights that change over time).
  - "Improved memory" keeps a broader rolling summary, and users can revert to the legacy explicit list.
  - Not available as an API. — [OpenAI Help, Memory FAQ](https://help.openai.com/en/articles/8590148-memory-faq) (from snippets)
- **Google Vertex AI Agent Engine Memory Bank.** Managed and topic-scoped, as described in Q2. It integrates with Agent Engine Sessions and runs asynchronously. Managed GCP only. — [Google Cloud, Memory Bank](https://docs.cloud.google.com/agent-builder/agent-engine/memory-bank/overview)

### Inferences
- **Fits Postgres without new infrastructure:** Mem0 OSS with pgvector, LangGraph PostgresStore, Letta (self-hosted, which I believe uses Postgres; not verified here), or a home-grown memory table with the Claude memory-tool or Mem0-style ADD/UPDATE/DELETE semantics.
- **Needs a graph DB:** Graphiti (Neo4j, FalkorDB and others). That is heavy for small tenants.
- Zep's LongMemEval weakness on "single-session-assistant" questions suggests extraction-only memory loses details of what the assistant itself said, such as the exact post drafts it proposed. Keeping the raw `chat_messages` searchable covers this.

### Gaps
- I did not verify Letta's self-hosting storage (Postgres or pgvector), archival memory internals or sleep-time agents. The memory-blocks page does not cover them.
- I did not verify which Graphiti backends are officially supported (FalkorDB, Kuzu, Neptune). The search returned no Graphiti docs.
- I did not read LangMem's specific APIs (memory manager, prompt optimizer).
- No independent paper evaluates ChatGPT memory internals. The only figure (52.9% on LoCoMo) comes from Mem0, a competitor.

## Q4. Benchmarks: LongMemEval, LoCoMo, MSC; best scores; criticism of vendor numbers

### Takeaway
LongMemEval (ICLR 2025, 500 questions, five abilities including knowledge updates and abstention) is now the preferred benchmark. LoCoMo is criticized as too short (a full-context baseline beats memory systems), missing knowledge-update questions, and containing data errors. 2026 vendor-reported scores cluster in the 90s on both, but they are not comparable: answer models, judge prompts and harnesses differ, and at least one independent reproduction found large gaps.

### Cited Findings
- **LongMemEval** (Oct 2024, revised Mar 2025, ICLR 2025).
  - 500 questions testing information extraction, multi-session reasoning, temporal reasoning, knowledge updates and abstention.
  - Commercial assistants and long-context LLMs show about a 30% accuracy drop across sustained interactions.
  - Proposed fixes: session decomposition, fact-augmented key expansion and time-aware query expansion. — [LongMemEval, arXiv 2410.10813](https://arxiv.org/abs/2410.10813)
- The LongMemEval_S context is about 115k tokens per question; this is the full-context baseline in Zep's paper. — [Zep paper](https://arxiv.org/html/2501.13956) (I did not verify the M ≈ 1.5M figure)
- **LoCoMo.**
  - Four scored categories: single-hop, multi-hop, temporal and open-domain.
  - The adversarial category 5 is excluded because it lacks ground truth.
  - Conversations average about 26k tokens. — [Mem0 paper](https://arxiv.org/html/2504.19413)
- **Zep's critique** (May 2025, updated Jun 2026; vendor rebuttal).
  - Zep says Mem0 misconfigured Zep: both speakers were assigned the user role, timestamps were placed in message text, and searches ran sequentially. Corrected, Zep scores 75.14% J.
  - Zep also criticizes LoCoMo as too short (full context about 73% beats Mem0 at about 68%), lacking knowledge-update tests, and containing wrong-speaker, image-related and ambiguous questions. — [Zep blog](https://www.getzep.com/blog/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory/)
- **2026 vendor claims** (self-reported, not comparable):
  - Mem0: 92.5% LoCoMo, 93.4–94.4% LongMemEval, 64.1% BEAM-1M.
  - Supermemory: a recall@20 figure (a retrieval metric, not answer accuracy) and about 81.6% LongMemEval.
  - Hindsight: 94.6% LongMemEval-S. — [Mem0 blog, AI memory benchmarks in 2026](https://mem0.ai/blog/ai-memory-benchmarks-in-2026); [LongMemEval explained, Vectorize](https://vectorize.io/articles/longmemeval-explained); [Supermemory research](https://supermemory.ai/research/longmembench.md) (from search snippets; vendor marketing)
- **Independent reproduction** (2026; the author works at Maximem.ai, maker of the competing product Synap):
  - Mem0's 93.4% LongMemEval reproduced as 57.5% before Mem0's April 14, 2026 update and 73.8% after it.
  - The author attributes the gap to Mem0's eval prompts: answer rules tied to specific question IDs, hidden reasoning, and lenient judge prompts that can promote wrong answers to correct but not demote correct ones. — [dev.to, State of AI memory 2026: claimed vs observed](https://dev.to/gaurav_dadhich/the-state-of-ai-memory-in-2026-claimed-vs-observed-1n94)
- The Zep paper criticizes DMR (MemGPT's benchmark) for relying on single-turn fact retrieval and for ambiguous questions. — [Zep paper](https://arxiv.org/html/2501.13956)

### Inferences
- Headline benchmark numbers should not drive the choice. Both benchmarks are English and about personal chit-chat, not business facts.
- A small internal eval set is more informative: 30–50 Vietnamese questions such as "what promotion did we agree on last week?" or "what's the price of the new dish?", including knowledge-update cases.

### Gaps
- I did not research MSC (Multi-Session Chat, Meta 2021; older). I have no current scores for it.
- No neutral, maintained leaderboard exists. All current rankings are vendor-run or vendor-affiliated.

## Q5. Practical recommendations for small per-tenant data that is mostly structured business data; multilingual (Vietnamese) concerns

### Takeaway
When most of the "memory" is already structured rows (brand profile, menu, posts, plans), the strongest pattern is to inject a compact, authoritative profile block built from the DB into every prompt, and add a small "notes" or facts table only for preferences stated in chat that have no column. Use a recent-turns-plus-summary scheme for chat history and keep the raw history searchable. Benchmarks show full context or small pinned blocks work well at small scale. Multilingual research shows non-English memory pipelines lose about 10 points, mostly at the retrieval and answering stages, not at extraction.

### Cited Findings
- Zep's stated design goal is to combine "unstructured conversational data with structured business data". — [Zep paper abstract](https://arxiv.org/abs/2501.13956)
- Letta pins memory blocks in context (no retrieval needed), with a description that guides edits and with read-only blocks for policy data. This maps directly onto a "brand profile" block generated from DB rows. — [Letta docs, Memory blocks](https://docs.letta.com/guides/agents/memory-blocks)
- At small scale, retrieval-based memory can lose to full context:
  - On LoCoMo (about 26k tokens), full context scored 72.9% vs Mem0 66.9%. — [Mem0 paper](https://arxiv.org/html/2504.19413)
  - Zep lost to full context on single-session-assistant questions. — [Zep paper](https://arxiv.org/html/2501.13956)
- Google's Memory Bank extracts only facts that match declared "memory topics". This is a way to constrain extraction to business-relevant categories (for example dishes, audience, tone, promotions). — [Google Cloud, Memory Bank](https://docs.cloud.google.com/agent-builder/agent-engine/memory-bank/overview)
- The OpenAI cookbook takes memory notes only from explicit user messages, not from assistant guesses. This reduces poisoning. — [OpenAI Cookbook, Context personalization](https://developers.openai.com/cookbook/examples/agents_sdk/context_personalization)
- **Multilingual evidence:** "Same Conversation, Different Languages" (NeurIPS 2026) tested LangMem, Mem0, Graphiti and Cognee in English, Spanish, Hindi and Chinese.
  - Non-English was worse in 11 of 12 system-language pairs, by 9.8 points on average.
  - Answering: even when given all correct memories, LLMs selected the full required set 7–12 points less often.
  - Retrieval: misses rose by 1.1 points (Spanish) to 13.5 points (Hindi, mainly Mem0 and Graphiti).
  - Extraction: isolated extraction stayed within about 1 point of English. — [NeurIPS 2026 abstract](https://neurips.cc/virtual/2026/169562)
- Non-English memory benchmarks are only now appearing, for example RUMBA for Russian with an aligned English translation. I found none for Vietnamese. — [RUMBA, arXiv 2607.21447](https://arxiv.org/abs/2607.21447) (from search snippet)

### Inferences
- **Recommended layering** for this product (inference, combining the sources above):
  1. A **brand context block** rendered from DB tables on every call: brand profile, current menu and prices, active promotions, recent posts and their status. It is authoritative and read-only to the model.
  2. A small **`brand_memory` facts table** for chat-stated preferences, such as "don't use slang" or "the owner dislikes red". Each row has a source message ID, valid_from and invalidated_at, a status (proposed or confirmed), and a topic constrained to a fixed list. Write it in the background with Mem0-style ADD/UPDATE/INVALIDATE/NOOP. Show it to the owner for confirmation, like ChatGPT's saved memories.
  3. **Per-conversation history**: the last N turns verbatim plus a structured rolling summary stored in Postgres, regenerated asynchronously when a token budget is exceeded, using a provider-agnostic summarizer.
  4. **Optional recall over the raw `chat_messages`** with Postgres full-text search or pgvector, for "what did we say about X" questions.

  The data volume per tenant is small, so a dedicated memory vendor or a graph DB is probably unnecessary.
- **Vietnamese-specific cautions:**
  - Retrieval is the weak stage in non-English, so prefer deterministic DB lookups over embedding search for business facts. If you use embeddings, choose a multilingual model and consider hybrid BM25 + vector. Postgres's default full-text configurations do not handle Vietnamese tokenization, and diacritics or unaccented input ("pho" vs "phở") need normalization. This is general knowledge, not verified in this research.
  - Keep memory and summaries in Vietnamese, the same language as the queries. The NeurIPS paper ties answer-stage errors to the language of the stored memories.
- Product rule: the persona must not mention AI. Memory-confirmation UI copy should be phrased as the team's notes ("Đội đã ghi lại: …").

### Gaps
- I found no Vietnamese-specific memory benchmark or case study.
- I did not verify which embedding models perform best on Vietnamese, or Postgres full-text options for Vietnamese.
- I found no published case study of an SMB, multi-tenant SaaS assistant memory design with metrics.
