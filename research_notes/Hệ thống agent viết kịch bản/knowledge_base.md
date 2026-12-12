# Knowledge-Base Design for Multi-Tenant, Multi-Industry AI Marketing Content Generation

Scope: how to organize brand and industry knowledge for a Postgres-based SaaS (Vietnamese F&B brands now, other industries later). Covers what commercial products publicly document, RAG vs structured injection vs fine-tuning, hierarchical/scoped retrieval in Postgres/pgvector, templates and prompt versioning, and context-engineering guidance. Research date: 2026-12-11. Vendor pages change often, and several vendor help centers blocked automated fetching (Jasper help center returned 403). Some details below therefore come from search-result snippets of official pages rather than full-page reads; these are marked where relevant.

## 1. How commercial products structure brand knowledge, style guides and templates

### Takeaway
Every major product splits brand context into the same few objects. **Voice** is learned from writing samples and then edited as text. **Knowledge** is uploaded documents retrieved at generation time. **Style/terminology rules** are discrete, enforceable rules. **Audiences** are structured profiles. **Visual kit** covers logos, colors and fonts. These objects are scoped per brand and applied automatically at generation time, usually with one active item per type. Typeface publicly documents explicit house-of-brands hierarchy resolution (rule inheritance plus conflict surfacing). HubSpot documents per-channel tone overrides. Both closely match a system → industry → brand layering design.

### Cited Findings
**Jasper (Jasper IQ / Brand IQ)**
- Jasper IQ is presented as a "Context" layer that turns brand, products and audiences into context governing every output. Brand IQ components listed: Brand Voice, Visual Guidelines (color palettes, image styles, layout rules), Style Guide (grammar/style rules), Knowledge and Product IQ. — [Jasper Brand IQ](https://www.jasper.ai/brand-iq)
- Jasper says it flags brand violations and suggests on-brand replacements. It also offers a separate "Brand Compliance Diagnostic" that scans public content. — [Jasper Brand IQ](https://www.jasper.ai/brand-iq)
- Brand Voice is built from uploaded writing samples that Jasper analyzes for tone and style. The Knowledge Base stores product details, messaging and FAQs that Jasper uses during generation. Only Admins can set the default workspace Brand Voice. (Search snippets of the help center; fetch was blocked.) — [Jasper Help: Brand Voice](https://help.jasper.ai/hc/en-us/articles/18618693085339-Brand-Voice); [Jasper Help: Jasper IQ](https://help.jasper.ai/hc/en-us/articles/18618654325787-Jasper-IQ)
- Style Guide (Business plan only): Jasper applies style rules automatically at generation time, "the same way Brand Voice, Audiences, and Knowledge work." Only one style guide can be active at a time, consistent with Brand Voice and Audiences. Admins and Managers edit rules, while Writers can only apply them. Grammar & Punctuation built-in rules are recommended before custom instructions. Jasper can auto-draft a Style Guide from Knowledge Base documents, but users should review and refine it. (Search snippets.) — [Jasper Help: Style Guide](https://help.jasper.ai/hc/en-us/articles/25925092890011-Style-Guide)

**Typeface (Brand Kit / Brand Graph / Hub)**
- Brand Kit is the step where users teach Typeface about the brand: voice, default language, and rules for words to avoid or replace. Only Owners can edit it. — [Typeface Academy: Getting started](https://typeface.ai/education/typeface-academy/getting-started-with-typeface)
- Audiences are saved profiles (age, gender, interests, spending behavior). In Typeface Hub, users can define them manually or import segments from CDPs; Typeface Connect lists integrations such as Dynamics 365, BigQuery and ActionIQ. — [Typeface Academy: Audiences](https://typeface.ai/education/typeface-academy/tailor-messaging-to-specific-audiences); [Typeface Hub launch blog](https://typeface.ai/blog/introducing-typeface-hub-our-next-chapter-in-multimodal-ai-now-available-to-all)
- "Brand Graph" product page (2026), the closest public analogue to a layered KB:
  - **Ingestion:** brand book, style guide and writing samples (from upload, Google Drive or SharePoint) are converted into a *structured* brand kit.
  - **Voices:** per-channel voices (blog, social, email), plus "AuthorKits" that capture an individual's voice.
  - **"Brand Linting":** checks extracted rules for schema violations, duplicates, contradictions, broken cross-references and boundary conditions.
  - **"Hierarchy Resolution":** for house-of-brands setups, builds an ancestry graph, resolves rule inheritance, surfaces conflicts for human approval, and reconciles co-branded/partner content.
  - **"Real-Time Enforcement":** blocks banned terms, injects rules and tone into generation, applies channel nuances (e.g., emoji use), and names the rule that fired and why. — [Typeface Brand Graph / Brand Agent page](https://www.typeface.ai/product/brand-agent)

**Copy.ai (Infobase, Brand Voice, Workflows)**. Copy.ai docs are now hosted on a Fullcast support domain.
- Infobase is a knowledge store of company information that Chat and Workflows can reference. Entries can be up to 10 MB each, and users reference an entry in a prompt by typing "@". Typical contents are style guidelines, ICP/persona details and product messaging. — [Copy.ai Infobase feature page](https://copy.ai/features/infobase); [Copy.ai blog: Infobase](https://www.copy.ai/blog/infobase-by-copyai)
- Brand Voice is built by analyzing existing writing, which can be scraped from a URL. In Workflows the recommended route is a "Rewrite with Brand Voice" action. The documented workaround is to paste Brand Voice text into an Infobase document so a workflow step can reference it. This shows voice ends up stored as plain retrievable text. — [Copy.ai docs (Fullcast): Getting started with Brand Voice](https://support.fullcast.com/copy-ai/docs/getting-started-with-brand-voice); [Copy.ai support: add brand voice to workflows](https://support.copy.ai/en/articles/8872169-how-do-i-add-brand-voice-to-my-workflows); [Copy.ai community](https://community.copy.ai/workflow-coaching-82/adding-a-brand-voice-to-an-existing-workflow-403)

**HubSpot Breeze (Brand Voice, Brand Assistant, Knowledge Vaults)**
- Brand voice has these fields:
  - personality/tone (max 4 characteristics)
  - company mission
  - terms to avoid
  - inclusivity settings
  - writing samples, each tagged with content type and target audience (≥500 words, with beginning/middle/end)
  - optional uploaded custom guide
  - an automated baseline generated from HubSpot content and the website, which users can then edit. — [HubSpot KB: Set up brand voice using AI](https://knowledge.hubspot.com/branding/set-up-brand-voice-using-ai)
- **Channel overrides:** brand voice can be turned off per channel, or set to a different tone (up to 4 characteristics) per channel. It is applied via "Apply brand identity" in blog, landing page, email, social and SMS editors, and is not applied retroactively to existing content. — [HubSpot KB](https://knowledge.hubspot.com/branding/set-up-brand-voice-using-ai)
- **Multi-brand:** Marketing Hub Enterprise with the Brands add-on supports a separate brand voice per brand, chosen via a brand dropdown. Professional/Enterprise only. Supported languages are EN, ES, PT, FR, DE and JA; Vietnamese is not listed. — [HubSpot KB](https://knowledge.hubspot.com/branding/set-up-brand-voice-using-ai)
- The Breeze brand assistant checks voice, visuals, templates and usage rules. Its reference material comes from "knowledge vaults" (internal docs, product details, process guidelines) attached to agents. A vault can be detached from one agent and stays available to others; without vaults the agent falls back to general knowledge. — [HubSpot KB: Brand assistant](https://knowledge.hubspot.com/branding/set-up-and-use-the-brand-assistant)

**Writer.com (Knowledge Graph, style guide, terms, voice profiles)**
- Writer's style guides can be org-wide or team-scoped. Style guide and terms only apply to WRITER Agent outputs once connected to a voice profile. A terms list (approved/banned terminology) is a separate published object. Enterprise gets custom writing rules. — [Writer support: team style guide](https://support.writer.com/article/27-team-styleguide); [Writer support: Adding terms](https://support.writer.com/article/69-adding-terms)
- Knowledge Graph is Writer's graph-based RAG, which feeds relevant data to its Palmyra LLMs. Data connectors are documented. — [Writer: graph-based RAG](https://writer.com/product/graph-based-rag); [Writer support index](https://support.writer.com/llms.txt)
- Vendor benchmark (June 2024): Knowledge Graph scored 86.31% on RobustQA vs 75.89% to 32.74% for seven vector-RAG approaches, with <0.6s average response. This is vendor-reported, and I found no independent replication. — [Writer RAG benchmark](https://writer.com/blog/rag-benchmark/); [ZenML LLMOps summary](https://www.zenml.io/llmops-database/evolution-from-vector-search-to-graph-based-rag-for-enterprise-knowledge-systems)

**Canva Magic Studio (Brand Kit + Brand Voice)**
- Brand voice guidelines are a free-text description of brand personality, entered in the Brand Kit. Only owners/admins/brand designers can edit. They are applied via "Generate in brand voice" or Magic Write's "Apply brand voice", including the "/" shortcut. Available on Pro, Teams, Education and Nonprofit plans. — [Canva Help: Brand voice](https://www.canva.com/help/brand-voice/)
- **Length conflict:** the help page states a 500-character limit, while the newsroom launch post said up to 500 words. — [Canva Help](https://www.canva.com/help/brand-voice/); contradicted by [Canva Newsroom: Magic Write](https://www.canva.com/newsroom/news/magic-write-ai-text-generator/)

### Inferences
- The shared pattern across vendors suggests a data model with these objects:
  - (a) **structured, small, always-injected:** voice descriptors (≤4 tone traits, mission, banned/replace terms), style rules, audience profiles, visual tokens
  - (b) **retrievable unstructured knowledge:** product docs, FAQs, menus as docs
  - (c) **example corpus:** writing samples tagged by channel and audience
  - (d) **channel-level overrides**
- "One active voice / style guide / audience at a time" (Jasper) and the brand dropdown (HubSpot) imply that resolution happens *before* generation into a single effective context. They do not merge many competing voices at runtime.
- Typeface's "Brand Linting" plus "Hierarchy Resolution" is a strong precedent for:
  - storing rules as typed records, not prose
  - validating them for contradictions
  - resolving inheritance (system → industry → sub-industry → brand) with explicit conflict reporting
  - logging which rule fired.
- None of these products advertises Vietnamese brand-voice support (HubSpot lists 6 languages). Vietnamese-specific tone (e.g., xưng hô pronoun choice such as "bạn/mình/quý khách") likely needs to be an explicit structured field, analogous to HubSpot's "pronoun usage" analysis.

### Gaps
- No vendor publishes internal schemas, retrieval algorithms or token budgets for how Brand Voice and Knowledge are injected (e.g., whether Jasper Knowledge is fully injected or chunk-retrieved).
- The Jasper help center could not be fetched (403), so plan limits and counts (e.g., number of voices, Knowledge size limits) are unverified.
- Writer Knowledge Graph internals and Copy.ai's current status/roadmap under Fullcast are not detailed publicly.
- I found no public documentation of an "industry layer" (industry-wide default knowledge shared across tenants) in any of these products. They are brand-centric.

## 2. RAG vs structured context injection vs fine-tuning (voice and factual accuracy)

### Takeaway
For facts (prices, menus, addresses, hours), the evidence favors retrieval or direct injection from a source of truth over fine-tuning. Fine-tuning learns new facts poorly. RAG also still hallucinates at meaningful rates (17–34% in legal RAG tools), so post-generation verification against structured data and citation/attribution are needed. For small per-brand knowledge (<200k tokens), Anthropic recommends putting the whole knowledge base in the prompt with caching instead of building RAG.

### Cited Findings
- Ovadia et al. (EMNLP 2024): compared unsupervised fine-tuning vs RAG for knowledge injection across tasks. Findings:
  - RAG consistently outperforms fine-tuning, for both previously seen and entirely new knowledge.
  - LLMs struggle to learn new facts through unsupervised fine-tuning.
  - Exposure to many paraphrased variations of a fact helps. — [arXiv 2312.05934](https://arxiv.org/abs/2312.05934); [ACL Anthology](https://aclanthology.org/2024.emnlp-main.15)
- Stanford (Magesh et al., J. Empirical Legal Studies 2025), testing commercial RAG legal tools on 200+ queries:
  - Lexis+ AI and Ask Practical Law AI gave incorrect info >17% of the time, and Westlaw AI-Assisted Research >34%.
  - RAG reduced errors vs general chatbots, which earlier Stanford work found hallucinated 58–82% on legal queries.
  - Daniel Ho called RAG "no panacea".
  - A cause is that retrieval relevance ≠ text similarity. — [Stanford HAI](https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-or-more-benchmarking-queries); [Paper PDF](https://dho.stanford.edu/wp-content/uploads/Legal_RAG_Hallucinations.pdf)
- Anthropic Contextual Retrieval:
  - **Small KBs:** if a knowledge base is under ~200,000 tokens (~500 pages), skip RAG and include the whole KB in the prompt. Prompt caching cuts latency >2x and cost up to 90%.
  - **Retrieval failure rates (top-20, baseline 5.7%):** contextual embeddings reduce failures 35% (to 3.7%), adding contextual BM25 reaches 49% (2.9%), and adding reranking reaches 67% (1.9%).
  - **Pipeline:** retrieve top-150, rerank, pass top-20 (20 beat 5 or 10). One-time contextualization cost is ~$1.02 per million document tokens. — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- Claude "search result" content blocks: developers pass their own retrieved items as `search_result` blocks with `source` (e.g., `kb://article-1234`), `title` and text content, and receive citations (`search_result_location`) pointing to the source. Caveats: JSON-only output prompts may yield few or no citations, and Bedrock support is limited to specific models. — [Claude Docs: Search results](https://platform.claude.com/docs/en/build-with-claude/search-results)
- Writer claims graph-based RAG beats vector RAG on RobustQA (86.31% vs ≤75.89%). This is vendor-reported. — [Writer benchmark](https://writer.com/blog/rag-benchmark/)

### Inferences
- **Hard facts** (price, menu item, combo contents, address, opening hours, promo dates, hotline) belong in typed Postgres tables (e.g., `menu_items`, `locations`, `promotions`) as the single source of truth. Inject them as compact structured blocks (JSON/table) only for the entities referenced by the brief, not as embedded prose. After generation, run a deterministic check that every price, phone number, address and date in the output matches a DB value. Regex/NER extraction followed by lookup is cheap and avoids relying on the LLM's self-assessment.
- **Brand voice:** given the RAG-over-fine-tuning evidence for facts and the vendor pattern (voice = descriptors + samples), few-shot examples plus structured voice descriptors are the practical default. Fine-tuning per brand is costly with many tenants and is not needed for facts. No source found directly benchmarks voice fidelity of fine-tuning vs few-shot.
- **Size of per-brand knowledge:** a typical Vietnamese F&B brand's knowledge (menu, story, locations, policies) is likely far below 200k tokens. Full injection plus prompt caching per brand may beat building a vector pipeline initially, with RAG reserved for large catalogs or historical content libraries.
- Passing KB items as citable blocks with stable IDs (`kb://brand/123/item/456`) gives per-generation attribution for free.

### Gaps
- No study found that measures hallucination rates specifically for marketing copy facts (prices/menus/addresses) or Vietnamese-language generation.
- No direct head-to-head evidence found on fine-tuning vs few-shot for brand-voice adherence.

## 3. Hierarchical/scoped retrieval, metadata filtering, multi-tenancy, GraphRAG, pgvector

### Takeaway
In Postgres, the standard multi-tenant pattern is:
- a `tenant_id`/`brand_id` column on every chunk
- RLS for isolation (also include the explicit predicate in queries)
- pgvector ≥0.8 iterative scans, or per-tenant partial indexes/partitions, to avoid over-filtering recall loss.

Hierarchy (system → industry → brand) is not a built-in feature anywhere. It is implemented as scope metadata plus resolution logic, as in Typeface's ancestry graph. GraphRAG helps global "summarize everything" questions but is costly. LazyGraphRAG cuts indexing cost to roughly vector-RAG levels.

### Cited Findings
- Supabase's official "RAG with Permissions" guide:
  - pgvector lives in Postgres, so RLS gives fine-grained access control on embeddings.
  - The example stores `document_sections` with embeddings, plus `owner_id` on documents, with an RLS policy joining sections to their owning document.
  - For direct connections, set a session variable with the user ID.
  - Permissions can come from external sources via FDW. — [Supabase: RAG with Permissions](https://supabase.com/docs/guides/ai/rag-with-permissions)
- RLS pitfalls: the service_role key bypasses RLS, and table owners bypass it unless FORCE RLS is set. SECURITY DEFINER functions also skip RLS. Practitioners recommend RLS plus an explicit tenant predicate ("relevance is not authorization"). — [Supabase RLS docs](https://supabase.com/docs/guides/database/row-level-security); [Render: Multi-tenant RAG with pgvector](https://render.com/articles/multi-tenant-rag-postgresql-pgvector); [Level Up: Relevance Is Not Authorization](https://levelup.gitconnected.com/multi-tenant-rag-in-next-js-relevance-is-not-authorization-4bfcfd30ca32)
- Over-filtering: with approximate indexes, pgvector applies filters *after* the index scan. If a condition matches 10% of rows with HNSW and default `ef_search=40`, only ~4 rows match on average.
  - pgvector 0.8.0 added `hnsw.iterative_scan` / `ivfflat.iterative_scan` (strict or relaxed ordering) that keep scanning until enough rows match, bounded by `hnsw.max_scan_tuples` (default 20,000) / `ivfflat.max_probes`.
  - 0.8.0 also improved planner cost estimation so the planner can choose B-tree indexes for selective filters. — [PostgreSQL.org: pgvector 0.8.0 released](https://www.postgresql.org/about/news/pgvector-0.8.0-released-2952/); [AWS blog on pgvector 0.8.0](https://aws.amazon.com/blogs/database/supercharging-vector-search-performance-and-relevance-with-pgvector-0-8-0-on-amazon-aurora-postgresql); [pgEdge docs](https://docs.pgedge.com/pgvector/v0-8-0/iterative-index-scans/)
- Multi-tenant index options (practitioner guidance):
  - partial HNSW index per tenant (`WHERE tenant_id = …`), for a small, stable set of large tenants
  - LIST partitioning by tenant with HNSW per partition, where queries must include `tenant_id` for partition pruning
  - plain B-tree on `tenant_id` for exact search when a tenant's slice is small.

  Also: in a shared HNSW index, small tenants' vectors are scattered among a dominant tenant's nodes, causing variable recall and latency. HNSW supports up to 2,000 dims for `vector` and 4,000 for `halfvec`. — [Render article](https://render.com/articles/multi-tenant-rag-postgresql-pgvector); [AWS: multi-tenant vector search with Aurora PostgreSQL](https://aws.amazon.com/blogs/database/self-managed-multi-tenant-vector-search-with-amazon-aurora-postgresql)
- Microsoft GraphRAG / LazyGraphRAG:
  - LazyGraphRAG indexing cost is identical to vector RAG and 0.1% of full GraphRAG.
  - For global queries, it matches GraphRAG Global Search quality at >700x lower query cost, or significantly outperforms competitors at 4% of the cost; the two figures reflect different budgets.
  - Dynamic community selection cut global-search cost 77%.
  - An independent paper measured ~196 LLM calls per global-search query.
  - Most numbers are vendor-reported. — [Microsoft Research: LazyGraphRAG](https://www.microsoft.com/en-us/research/blog/lazygraphrag/); [MSR: dynamic community selection](https://www.microsoft.com/en-us/research/blog/graphrag-improving-global-search-via-dynamic-community-selection/); [Azure: GraphRAG costs explained](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/graphrag-costs-explained-what-you-need-to-know/4207978)
- Typeface "Hierarchy Resolution": ancestry graph, rule inheritance, conflict surfacing for house-of-brands. — [Typeface Brand Graph](https://www.typeface.ai/product/brand-agent)
- HubSpot channel-level voice override, a two-level brand → channel inheritance. — [HubSpot KB](https://knowledge.hubspot.com/branding/set-up-brand-voice-using-ai)

### Inferences
- Recommended Postgres shape, an inference that combines the above:
  - A single `knowledge_items` table with `scope_level` (`system|industry|sub_industry|brand|location|campaign`) and `scope_id`, plus `industry_id`, `brand_id` (nullable for shared layers), `kind` (fact | rule | voice | example | template | doc_chunk), `priority`, `version`, `valid_from/valid_to`, `status`, and `embedding halfvec`.
  - Retrieval filter: `WHERE (scope_level='system') OR (scope_level='industry' AND scope_id = :industry) OR (scope_level='sub_industry' AND scope_id = :sub) OR (brand_id = :brand)`.
  - Resolution: for rules/settings keyed by `key`, take the most specific scope (brand > sub-industry > industry > system) using `DISTINCT ON (key) ... ORDER BY key, specificity DESC`. Free-text docs are union-retrieved with a specificity boost in reranking.
  - Shared industry/system rows need RLS policies that allow read-by-all but write-by-admin, so they must not be filtered by `tenant_id` equality alone.
- Shared industry-level rows (e.g., Vietnamese F&B regulations, Tết seasonality, food-safety claim rules) are read by every F&B tenant. This is a reason to keep them in a small, separately indexed table or fully injected, rather than in a skewed shared HNSW index.
- GraphRAG is probably overkill for brand marketing KBs. A lightweight explicit graph (brand → products → locations → promotions as relational FKs) already gives the "graph" benefits in Postgres.

### Gaps
- No authoritative benchmark found comparing shared-index-with-iterative-scan vs per-tenant partitions at different tenant counts.
- No published reference architecture found for system → industry → brand inheritance in RAG specifically. The design above is inferred.

## 4. Templates/playbooks as data (AIDA, PAS, hooks) and prompt/template versioning

### Takeaway
No peer-reviewed study benchmarks AIDA/PAS prompting specifically. Frameworks are practitioner conventions best stored as data: a framework definition with ordered slots, plus per-industry/brand variants. Prompt registries all share the same core model: named prompt → immutable versions → movable labels/tags (production/staging) → fetch by label → link version to traces. Humanloop shut down on 2025-09-08, so Langfuse (open-source, can self-host on Postgres) and LangSmith are the main remaining options among those named.

### Cited Findings
- No arXiv paper found that tests AIDA or PAS prompts directly. The closest are:
  - MarketingFM (arXiv 2506.17863): retrieval-augmented keyword-specific ad copy, plus "AutoEval-Update", which iteratively refines evaluation prompts/criteria.
  - arXiv 2512.03373: compares LLM vs human ads via personality-based and persuasion principles. — [arXiv 2506.17863](https://arxiv.org/html/2506.17863v1); [arXiv 2512.03373](https://arxiv.org/html/2512.03373v1)
- Practitioner guidance (not peer-reviewed): AIDA = Attention, Interest, Desire, Action. PAS = Problem, Agitate, Solution, suited to short formats, while AIDA suits landing pages where the audience doesn't recognize the problem. Listing forbidden phrases in prompts is advised. — [Futurecraft: AI ad copy frameworks](https://futurecraft-pro.pages.dev/blog/ai-ad-copy-frameworks); [InterviewBit: AI copywriting](https://www.interviewbit.com/varsity/blog/ai-copywriting/)
- Langfuse prompt management:
  - Re-creating a prompt with the same name adds a new version.
  - Labels (`production`, with `latest` auto-applied to new versions) select which version is served. SDKs fetch `production` by default, or the API takes `?label=` / `?version=`.
  - Client-side caching keeps serving prompts if Langfuse is unreachable.
  - Text vs chat prompt types are fixed at creation, and `{{variables}}` are filled via `compile()`.
  - Prompt references/composability exist, and prompts can be linked to traces to analyze performance by version. — [Langfuse: Prompt management get started](https://langfuse.com/docs/prompt-management/get-started)
- LangSmith:
  - Commit tags point at specific prompt commits.
  - `staging`/`production` are reserved environment tags set via a promotion flow, and rollback moves the environment pointer.
  - Only prompt owners can tag/promote.
  - Webhooks fire on `commit`, `tag:create` and `tag:update`, and the SDK can pull a prompt at a specific commit. — [LangSmith: Manage prompts](https://docs.langchain.com/langsmith/manage-prompts); [LangChain changelog: prompt tags](https://changelog.langchain.com/announcements/prompt-tags-in-langsmith-for-version-control)
- Humanloop: billing stopped 2025-07-30 and the platform sunset on 2025-09-08 after Anthropic hired its co-founders and most of the team (TechCrunch, 2025-08-13). Accounts and data were deleted after the sunset. Sources disagree on whether IP transferred. — [Humanloop changelog](https://humanloop.com/docs/changelog); [TechCrunch](https://techcrunch.com/2025/08/13/anthropic-nabs-humanloop-team-as-competition-for-enterprise-ai-talent-heats-up)
- Jasper's Style Guide can be auto-drafted from Knowledge docs but requires human review, a "generated template, human-approved" pattern. — [Jasper Help: Style Guide](https://help.jasper.ai/hc/en-us/articles/25925092890011-Style-Guide)

### Inferences
- Store frameworks as rows, e.g.:
  - `frameworks(id, code='PAS', slots jsonb=[{key:'problem',guidance,max_chars},...])`
  - `hook_formulas(id, pattern, industry_id nullable, channel)`
  - `templates(id, framework_id, channel, industry_id, brand_id nullable, version, status)`

  Templates then inherit through the same scope resolution as knowledge (brand override > industry default > system default).
- The prompt-registry model (immutable versions + movable labels) can be replicated directly in Postgres for templates and system prompts (`prompt_versions` + `prompt_labels`). Alternatively, Langfuse can be self-hosted. Its open-source deployment uses Postgres (plus ClickHouse in v3), which was not verified in this session, so check that before relying on it.
- Each generation should record `template_version_id` and `prompt_version_id` so outputs can be compared by version (as Langfuse/LangSmith link prompts to traces).

### Gaps
- No empirical evidence found that framework-structured prompts (AIDA/PAS) improve engagement over unstructured prompts for LLM output.
- PromptLayer documentation was not reviewed in this session.

## 5. Context engineering guidance, token budgeting, and logging knowledge used per generation

### Takeaway
Anthropic frames context as a finite "attention budget" subject to "context rot." The goal is the smallest high-signal token set. It recommends a hybrid approach: load stable essentials up front and retrieve the rest just-in-time. Use a few canonical examples rather than exhaustive rule lists, and write system prompts at the "right altitude." Combine this with citation-capable blocks and stored references, and per-generation provenance logging becomes straightforward.

### Cited Findings
- Anthropic, "Effective context engineering for AI agents":
  - **Definition:** context engineering is curating and maintaining the optimal set of tokens during inference.
  - **Context rot:** recall degrades as context grows. Context is "a finite resource with diminishing marginal returns."
  - **System prompts and examples:** prompts should sit at the "right altitude" (between brittle if-else logic and vague guidance). Start minimal and add instructions based on observed failures. Prefer diverse canonical examples over lists of edge-case rules.
  - **Retrieval:** pre-retrieval (embeddings) vs just-in-time retrieval via lightweight references (paths, stored queries). The hybrid approach loads some data up front, e.g., Claude Code loads CLAUDE.md files at start and uses glob/grep as needed. The balance depends on how dynamic the content is.
  - **Long tasks:** compaction, structured note-taking and sub-agents that return condensed summaries of ~1,000–2,000 tokens.
  - **Guiding principle:** the smallest set of high-signal tokens that maximizes the desired outcome. — [Anthropic Engineering: Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Long-context vs retrieval threshold: <200k-token KBs can be injected whole with prompt caching. — [Anthropic: Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- Citation/provenance: `search_result` blocks carry a `source` ID, and responses return citations referencing that source and title. — [Claude Docs: Search results](https://platform.claude.com/docs/en/build-with-claude/search-results)
- Typeface enforcement "names the rule that fired and why", vendor precedent for rule-level attribution. — [Typeface Brand Graph](https://www.typeface.ai/product/brand-agent)
- Langfuse/LangSmith link prompt versions to traces for per-version analysis. — [Langfuse](https://langfuse.com/docs/prompt-management/get-started); [LangSmith](https://docs.langchain.com/langsmith/manage-prompts)

### Inferences
- Suggested context assembly order for a script/caption generation call:
  1. system prompt (stable, cached)
  2. industry layer (stable per industry, cached)
  3. brand voice descriptors + 2–4 tagged writing samples matched by channel (cached per brand)
  4. resolved rules (banned terms, claims policy)
  5. structured facts for entities in the brief (JSON from DB)
  6. top-k retrieved doc chunks
  7. framework/template slots
  8. the brief.

  Putting stable layers first maximizes prompt-cache hits across a brand's generations.
- Token budgeting: set per-layer caps (e.g., voice ≤1k tokens, examples ≤2k, facts ≤1k, retrieved ≤3k). Anthropic's rot/attention-budget guidance argues for caps rather than "include everything", even when the window allows it. The specific numbers are illustrative, not sourced.
- Provenance log: a `generation_context_items(generation_id, knowledge_item_id, item_version, scope_level, role[injected|retrieved|cited], rank, score)` table, plus `prompt_version_id`, `template_version_id`, `model`, and output fact-check results. This enables:
  - audits ("why did it say 45k VND?")
  - invalidation when a menu price changes (find affected drafts)
  - quality analytics by knowledge item.

### Gaps
- No public source found specifying how Jasper/Typeface/HubSpot log which knowledge items were used per generation, beyond Typeface's "rule that fired" claim.
- No quantitative source found on optimal per-layer token allocation for marketing generation.
