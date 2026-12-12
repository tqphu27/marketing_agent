# Products and Craft: AI-Generated Social Content Plans and Short-Video Scripts (F&B / Local Business focus)

Research date: 2026-12-11. ~16 tool calls. Most product-level sources are vendor pages, and most "data" on hooks and retention comes from vendor blogs. Reliability is flagged inline.

## Q1. How do real products (Hootsuite, Buffer, Later, Sprout, Canva, Opus Clip, CapCut, TikTok Symphony, Predis, Ocoya, Lately) generate plans and scripts?

### Takeaway
The products share a simple pattern: **brand profile (one-sentence business description + voice + audience + logo/colors) -> topic/keyword or product -> idea list -> pick an idea -> draft (caption/script) -> inline edit -> render/schedule**. Only TikTok Symphony documents script-specific controls (tone, script style, POV, language, industry, preset templates), and it grounds scripts in "trending TikTok content." No product publishes independent performance results for its AI output.

### Cited Findings
**TikTok Symphony Creative Studio (most relevant for short-video scripts)**
- The script generator produces scripts "based on insights from trending TikTok content" and then turns them into video. Users pick a product **or** write a custom prompt, then choose **tone, script style, point of view, output language, and industry**. Custom mode includes **preset script templates**. Scripts can be edited inline and copied, then built into video "with media" or "with avatar" (a digital avatar narrates the script) — [TikTok Ads Help: How to generate scripts with Symphony Creative Studio](https://ads.tiktok.com/help/article/how-to-generate-scripts-with-symphony-creative-studio) (from search summary; a direct fetch of the page returned only an overview, so the field list is not fully confirmed).
- Symphony Creative Studio is generally available to all logged-in TikTok for Business users. Videos it makes are **automatically labeled "AI-generated"** — [TikTok Business blog: Symphony Creative Studio](https://ads.tiktok.com/business/en-US/blog/symphony-creative-studio).
- Features include video generation from "simple inputs," image generation from text prompts, a voiceover avatar, a **product avatar** (from a product image, it makes clips of an avatar holding or showcasing the product), translate & dub, a TikTok-style video editor, and **Symphony Agent**, which goes from a prompt plus product inputs, TikTok insights and creative inspiration to **storyboards** and generated videos. It produces "TikTok-optimized scripts, captions" and "conversational / native scripts." Inputs and outputs are not used to train other models "at this time," and the tool has "no direct connection to the TikTok algorithm" — [TikTok Ads Help: About Symphony Creative Studio](https://ads.tiktok.com/resources/help/article/about-symphony-creative-studio).
- Symphony was announced as a "Creative AI suite" — [TikTok Business blog: Meet TikTok Symphony](https://ads.tiktok.com/business/es/blog/tiktok-symphony-ai-creative-suite). Some 2025 TikTok pages still listed script generation as "upcoming," so the launch date is unclear (search summary of TikTok pages).

**Hootsuite OwlyWriter AI / OwlyGPT**
- Workflow: "Get inspired" -> enter a broad topic or keyword -> list of post ideas -> pick one -> the tool writes the post. Hootsuite says it can keep generating ideas to fill a calendar. It also generates **holiday-themed ideas tied to key dates** — [Hootsuite OwlyWriter AI page](https://www.hootsuite.com/platform/owly-writer-ai); [Hootsuite press release](https://www.hootsuite.com/en-gb/newsroom/press-releases/hootsuite-launches-owlywriter-ai).
- Hootsuite describes it as built on ChatGPT's model and "trained on Hootsuite's social media playbook." OwlyGPT adds pre-built prompt suggestions, e.g. "creative Instagram post ideas for this week" — [Hootsuite blog: AI content creation](https://blog.hootsuite.com/ai-content-creation/); [Hootsuite OwlyGPT](https://www.hootsuite.com/lp/owlygpt). Included in plans from about $99/user/month (vendor page).

**Buffer AI Assistant**
- Generates post ideas, repurposes existing posts, and condenses long content into short posts. It is text-only, with no credits system, and is free (Buffer is free for up to 3 channels). Buffer says posting, scheduling and planning themselves are **not** AI-powered — [Buffer AI Assistant](https://buffer.com/ai-assistant); [Buffer: 17 best AI tools](https://buffer.com/resources/ai-social-media-content-creation/).

**Sprout Social AI Assist**
- AI features are tiered: Standard has AI alt text, Professional adds AI Assist for drafting posts, and Advanced adds AI replies plus sentiment analysis in the Smart Inbox. Pricing sources conflict ($249 to $399 per seat per month) — [Agorapulse comparison, verified Sep 2026](https://www.agorapulse.com/blog/ai/best-ai-tools-for-social-media/); [Zapier](https://zapier.com/blog/best-ai-social-media-management.md).

**Canva Magic Studio**
- Bundles Magic Write, Text to Image, Magic Eraser/Expand and Background Remover in Pro (about $15/month). It is a design tool, and its text generation is separate from scheduling — [HubSpot: AI social media tools](https://blog.hubspot.com/marketing/AI-social-media-tools).

**Opus Clip (long video -> shorts)**
- Its **Virality Score runs 0–99**, and clips are sorted by it by default. Higher scores suggest a greater chance of engagement and shares. The score evaluates several aspects of a clip, **starting with the hook**. With the ClipAnything model it also checks relevance to the user's prompt. Pro/Starter plans only — [Opus Clip Help: Virality Score](https://help.opus.pro/docs/article/virality-score).
- Opus says its AI "identifies the most compelling hooks, extracts highlights from different parts of your video, and rearranges them into cohesive" shorts, and that the score comes from analysis of "thousands of viral videos." These are vendor claims, not validated — [Opus Clip home](https://www.opus.pro/home).

**Predis.ai / Ocoya**
- Ocoya: describe the business in one sentence -> it builds a **brand kit (voice, colours, audience)** that every later post is written against. Generates content in 25+ languages (per a single reviewer) — [Ocoya](https://www.ocoya.com/); [Lilach Bullock: Ocoya alternatives](https://www.lilachbullock.com/ocoya-alternatives/).
- Predis.ai onboarding: brand colors, logo, a 1–2 sentence business description -> generates posts and a calendar. Predis says most calendar tools assume content already exists, and Predis doesn't. A reviewer notes that emotional or very specific brand voice "often need a little human tweaking" — [Lilach Bullock: Predis alternatives](https://www.lilachbullock.com/predis-ai-alternatives/); [Predis: calendar tools](https://predis.ai/resources/social-media-content-calendar-tools/).

### Inferences
- A practical "brief schema" seen across tools: business description, brand voice, audience, brand assets, product/menu item, goal, tone, script style, POV, language, industry/vertical, platform. An agent system should take at least these inputs (Symphony's set is the richest reference).
- Two levels of generation: (1) **ideation** (topic -> many idea titles; Hootsuite, Buffer), then (2) **expansion** (idea -> caption, script or storyboard; Symphony Agent). Keeping these as separate steps lets the user pick a direction cheaply before full scripts are written.
- Opus Clip's "hook-first" scoring suggests building an automated **hook-quality critic** step into the pipeline.
- Symphony's automatic "AI-generated" labeling and Vietnam's new ad-labeling rules (Q5) suggest the output should include disclosure fields.

### Gaps
- **Later** (AI caption writer), **CapCut script-to-video**, **Lately.ai** (which learns brand voice from past high-performing posts), and **Canva Magic Design for video**: none of my searches returned primary documentation of their inputs or workflows. Not covered here.
- No product published independent results (lift in engagement, time saved) for AI-generated scripts or calendars.

## Q2. Short-form script structure that performs (hook, retention, pacing, shot list, on-screen text, CTA): TikTok, Meta Reels, YouTube Shorts guidance

### Takeaway
Official platform guidance is short and consistent: **state the proposition or product in the first 3 seconds**, keep it native and original, use sound and on-screen text, and include a CTA. Instagram's top-3 ranking signals are **watch time, likes per reach, and sends (shares) per reach**. Specific retention percentages circulating online come from vendor blogs and should be treated as directional only.

### Cited Findings
- TikTok guidance: "Introduce your content proposition in the first 3 seconds for better recall and awareness." TikTok's auction-ads guide says **over 63% of the highest-CTR videos highlight the key message or product within the first 3 seconds** — cited in the search summary from TikTok creative guidance via [Marketing Brew](https://www.marketingbrew.com/stories/2023/12/18/pay-attention-to-me-report-shares-brand-tips-for-catching-users-interest-on-tiktok) and [Opus Clip: TikTok hook formulas](https://www.opus.pro/blog/tiktok-hook-formulas). The 63% figure is TikTok-originated but was seen secondhand.
- TikTok's F&B guide lists: a hook in the first 3 seconds; deliberate use of trending sounds; **a clear CTA in every video**; optimizing for comments, shares and full watch-through. For ads: **open with a relatable problem -> the product as the solution** (example: "What should I cook for dinner?"); keep it native with trending sounds and effects — [TikTok for Business: Food advertising guide (SG)](https://ads.tiktok.com/business/en-SG/guides/food-advertising-guide).
- Weakly sourced benchmarks: 33% of viewers scroll past in the first 3 seconds; "strong hooks keep 80–90% through 3s, minimum viable 65–70%"; text overlays plus motion in the first 2 seconds give "up to 50% lift" in 3-second retention; the algorithm decides at about 1.5 seconds (Opus claim). **None of these could be traced to a primary source** — [Opus: first 3 seconds](https://www.opus.pro/blog/viral-tiktoks-first-3-seconds-2026); [Nestscale: hook rate](https://nestscale.com/blog/increase-tiktok-hook-rate.html); [Teleprompter: 3-second rule](https://teleprompter.com/blog/tiktok-3-second-rule).
- Recurring practitioner advice: write about **3 alternative hooks per video** and A/B test them on watch-through. Use **on-screen text**, because many viewers start with sound off. The hook must be "paid off" by the body — [Opus: TikTok hook formulas](https://www.opus.pro/blog/tiktok-hook-formulas); [tlinky: 3-second hook guide](https://tlinky.com/3-second-hook/).
- Instagram Reels: in January 2025 Mosseri named **watch time, likes per reach, and sends per reach** as the top signals. **3-minute Reels became eligible for recommendations (Feb 2025)**, but the advice is to stay under 3 minutes to reach non-followers. Instagram's creator blog says posting **original** content consistently is one of the most effective ways to grow. Watermarked or re-uploaded TikToks get reduced reach. **Trial Reels** (shown only to non-followers) are available to public accounts with 1,000+ followers since July 2025. Mosseri said they "almost always" get less reach, so compare trials with trials — [Instagram Creators blog: Finding success on Reels in 2025](https://creators.instagram.com/blog/the-latest-with-instagram?); [Instagram Creators: Helping creators of all sizes](https://creators.instagram.com/blog/helping-creators-of-all-sizes-break-through); [Buffer: Trial Reels](https://buffer.com/resources/instagram-trial-reels/); [Social Media Today](https://socialmediatoday.com/news/instagram-expands-access-trial-reels/752895/).
- YouTube Shorts: the limit rose from 60 seconds to **3 minutes** (late 2024). I found **no official YouTube guidance on hooks or ideal length**. Third-party guides suggest a hook in the first 1–3 seconds, a "15–50 second" sweet spot (based on pre-3-minute 2023 data, so caveated), deciding hook and payoff before filming, and ending soon after the payoff to encourage loops — [Piktochart: Shorts length](https://piktochart.com/blog/how-long-youtube-shorts/); [Descript](https://www.descript.com/blog/article/how-long-can-youtube-shorts-be); [Subscribr](https://subscribr.ai/youtube-strategy/perfect-youtube-short-length-structure-hooks).
- Authentic, phone-shot content outperforms polished commercial-style video for restaurants, and Instagram-style content cross-posted to TikTok rarely performs — [Malou: TikTok for restaurants 2026](https://www.malou.io/en-us/blog/tiktok-for-restaurants) (vendor).

### Inferences
- Script template to encode, combining the official points: **[0–3s HOOK: visual + on-screen text + spoken line stating the proposition/product] -> [body: payoff in beats of ~2–4s, each beat = one shot] -> [proof/reaction] -> [CTA: specific action + location/offer] -> [loop-back or end on the payoff]**. Each beat needs a shot description, on-screen text, VO/dialogue, sound cue and duration.
- Ad variant: problem -> solution (TikTok's documented structure). Organic food variant: "recipe reveal" (ingredients -> finished dish; see Q3).
- Generate 3 hooks per script and let the user (or a critic agent) pick, following the multi-hook testing practice.
- Optimize for **sends/shares** (Instagram) and **comments/full watch** (TikTok). CTAs like "tag someone you'd bring here" fit both.
- Each platform version should be exported **without watermarks** (Instagram originality penalty).

### Gaps
- No official TikTok, Meta or YouTube numbers on ideal length or pacing (cuts per second) were found. TikTok Creative Center "Top Ads" and Creative Insights pages were not fetched.
- No HubSpot or Sprout 2025–2026 report figures were retrieved in this pass.

## Q3. F&B / restaurant content patterns: pillars, recurring formats, cadence and timing, performance data

### Takeaway
Across TikTok's own F&B guide and industry blogs, the reliable F&B pillars are **process/behind-the-scenes, recipe reveal/menu highlight, staff/people, customer reaction/UGC, storytelling (origin of a dish), education, trend adaptation and seasonal**. The mix rule is **80% value/entertainment, 20% promotion**, with **recurring series** and posting timed to sales peaks. Performance stats are vendor-sourced.

### Cited Findings
- TikTok's F&B guide: an **80/20 split** (80% value, entertainment or education; 20% direct promotion). Tie content to goals (foot traffic, online orders, awareness). **Schedule around sales peaks**, e.g. a bakery posting Thu/Fri for weekend specials. Run **recurring themed series** such as a weekly recipe or ingredient feature. Formats: **recipe reveal** (ingredients first, then the finished dish, which builds anticipation and drives watch-to-end), quick recipe demos, behind-the-scenes (prep, sourcing, early-morning bake, chef developing a dish), trend adaptation (fill-in-the-blank trends), storytelling (origin of a signature dish), education (tips, ingredients, food safety; evergreen), seasonal (holidays, local events, produce), UGC (check-ins, contests). Communities: #foodtok, #mukbang, #storytime. Paid: **Spark Ads to boost organic winners**, location targeting for a delivery radius, micro-creators (10k–100k followers), tracking with promo codes — [TikTok for Business: Food advertising guide](https://ads.tiktok.com/business/en-SG/guides/food-advertising-guide) (a Vietnamese version exists: [vi](https://ads.tiktok.com/business/vi/guides/food-advertising-guide)).
- TikTok Marketing Science (Feb 2023): **72%** of TikTok users say they try new products or brands more often since joining, and over half tried a snack for the first time after creator or recommendation videos — same TikTok guide.
- The most effective restaurant TikTok content falls into **process, reaction and behind-the-scenes**. Food brands reportedly earn engagement rates nearly double the platform average. Restaurant Monbleu (Paris) got millions of views with fewer than 2,500 followers from BTS content alone. A trending sound can reportedly reach about 10x the audience of generic music. Consistency signals an active account — [Malou: TikTok for restaurants](https://www.malou.io/en-us/blog/tiktok-for-restaurants) (vendor; figures unverified).
- MOD Pizza: staff ("MODSquad") content performs best for the chain — [Nation's Restaurant News: TikTok primer](https://www.nrn.com/marketing/primer-tiktok-restaurants).
- Discovery data: a Toast survey found TikTok drives **38% of restaurant discovery among Gen Z** (summary of [Toast blog](https://pos.toasttab.com/th-us/blog/on-the-line/tiktok-marketing-for-restaurants)). An MGH survey of US users found **58% visited a restaurant after seeing it on TikTok** — [MGH](https://mghus.com/insights/survey-tiktok-drives-restaurant-sales-2/). Kantar (Indonesia) found TikTok/TikTok GO leads restaurant choice at **35%** — [Kantar: Dining in the Digital Age](https://www.kantar.com/campaigns/apac/dining-in-the-digital-age).
- Other practitioner idea lists: [ChowNow](https://get.chownow.com/blog/tiktok-marketing-for-restaurants/), [Otter](https://www.tryotter.com/blog/toolkit/tik-tok-for-restaurants), [SevenRooms](https://sevenrooms.com/en/blog/trending-tiktok-ideas-for-restaurants/), [CloudKitchens (updated Oct 2025)](https://cloudkitchens.com/blog/tiktok-marketing-for-restaurants).

### Inferences
- Suggested pillar set for an F&B playbook: (1) Kitchen/process & ASMR, (2) Menu hero / recipe reveal, (3) People (chef, staff, owner story), (4) Customer reaction / UGC / reviews, (5) Education / tips / ingredient origin, (6) Trend & seasonal, (7) Promo/offer (capped at about 20%).
- Each pillar maps to a script template with a default hook type: process -> "visual-first" hook with no talking; reaction -> "first bite" face; menu hero -> "the ingredient reveal"; people -> "POV: you're our chef at 5am"; promo -> problem/solution.
- Track outcomes beyond views (saves, reservations, visits, promo-code use), as the TikTok guide suggests.

### Gaps
- No independent dataset ranks restaurant pillars by performance.
- **Best posting times and cadence for F&B**: no reliable 2025–2026 primary data was retrieved (Sprout and Hootsuite "best time to post" reports were not fetched). Treat any specific cadence as an assumption. A common practitioner range is 3–5 posts/week, but that is unsourced here.

## Q4. Content calendar generation: balancing pillars, cadence, channels, seasonality/holidays (incl. Vietnam), campaign goals

### Takeaway
Commercial tools do little real "calendar intelligence." Hootsuite generates holiday-themed ideas and can produce ideas endlessly, Buffer explicitly says its planning is not AI, and Predis generates content to fill a calendar. Balancing logic (pillar ratios, peaks, holidays, goals) mostly comes from playbooks such as TikTok's 80/20 rule, posting around sales peaks, recurring series, and seasonal tie-ins. Those rules can be encoded directly.

### Cited Findings
- Hootsuite OwlyWriter generates **holiday-themed ideas** to time posts to popular dates and can keep generating ideas to fill a calendar — [Hootsuite press release](https://www.hootsuite.com/en-gb/newsroom/press-releases/hootsuite-launches-owlywriter-ai).
- In Buffer, "posting, scheduling, and planning aren't AI-powered" — [Buffer: Why we're doubling down on AI](https://buffer.com/resources/why-were-doubling-down-on-ai-at-buffer) / [Buffer AI tools list](https://buffer.com/resources/ai-social-media-content-creation/).
- Predis generates the content as well as the calendar slots — [Predis](https://predis.ai/resources/social-media-content-calendar-tools/).
- TikTok F&B rules: 80/20 value-to-promo split, posting before sales peaks, recurring series, seasonal/holiday/local-event tie-ins, goal-tied content (foot traffic, orders, awareness) — [TikTok food advertising guide](https://ads.tiktok.com/business/en-SG/guides/food-advertising-guide).
- Vietnam Tết: a Meta-linked Vietnam Tết playbook says **peak shopping occurs 2–4 weeks before Tết**, and top Tết content themes include shopping for Tết food, home decoration and cleaning — [Silverpush: Vietnam Tết brand growth playbook](https://cdn.silverpush.co/vietnam-tet-brand-growth-playbook.pdf); [Silverpush blog](https://silverpush.co/blogs/vietnam-tet-marketing-strategies/). A Decision Lab x Meta survey of 800+ consumers found "digital-first behaviors dominate" the Tết purchase journey — [Decision Lab Meta Tết report](https://www.decisionlab.co/decision-lab-meta-tet-report); [Decision Lab: Tết dual-wave demand & AI](https://www.decisionlab.co/blog/tet-consumer-trends-reshaped-by-dual-wave-demand-path-to-purchase-and-ai-integration).

### Inferences
- Calendar algorithm to encode: inputs are goal(s) (opening / new item / promo / off-peak traffic / awareness), posts per week per channel, pillars with target ratios (promo ≤20%), weekly recurring series slots, a seasonal calendar and business peaks. The system fills slots so that promo posts land 1–3 days before peaks (e.g. Thu/Fri before weekends), and holiday arcs start ahead of the holiday (for Tết, **2–4 weeks earlier**: teaser -> Tết menu/combo -> pre-order/delivery -> during-Tết opening hours -> post-Tết "back to work" offer).
- Campaign-goal arcs: **Opening** (countdown BTS -> menu reveal -> opening day reactions -> first-week UGC); **New item** (tease ingredient -> recipe reveal -> staff taste test -> customer reactions -> limited-time CTA); **Off-peak** (e.g. weekday-afternoon offer in a problem/solution format, posted shortly before the off-peak window).
- Vietnamese calendar anchors to include (general knowledge, not sourced in this pass): Tết Nguyên Đán, Rằm tháng Giêng, 8/3, 30/4–1/5, 1/6, Trung Thu, 20/10, 2/9, 20/11, Noel/New Year, plus shopping days (9/9, 10/10, 11/11, 12/12). These should be verified by another researcher.

### Gaps
- No primary documentation found of any tool's pillar-balancing algorithm.
- No sourced Vietnamese holiday-performance data for F&B posts.

## Q5. Vietnam-specific: TikTok usage, F&B marketing practices, advertising labeling rules

### Takeaway
TikTok reports about **70 million monthly users in Vietnam (2025)**. DataReportal counts 79.0 million social media user identities (Oct 2025). Food content is huge (9.3M+ food posts in 2025), and review content is a leading trend. The **amended Advertising Law No. 75/2025/QH15, effective 01/01/2026**, creates the role "người chuyển tải sản phẩm quảng cáo" (KOL/KOC), requires **clear ad identification**, requires that only verified or personally used products be promoted, and requires takedown within 24 hours on request.

### Cited Findings
- TikTok: about **70 million** monthly users in Vietnam, announced at the Southeast Asia Apps Summit 2025 (company figure, not audited) — [Tuoi Tre News](https://news.tuoitre.vn/tiktok-tops-460-million-monthly-active-users-in-southeast-asia-with-70-million-in-vietnam-103251029162827365.htm); [Bizhub/VNS](https://bizhub.vietnamnews.vn/tiktok-reaches-70-million-monthly-users-in-viet-nam-post389459.html).
- DataReportal: **76.2M** social media user identities (Jan 2025), **79.0M** (Oct 2025) — [Digital 2025: Vietnam](https://datareportal.com/reports/digital-2025-vietnam); [Digital 2026: Vietnam](https://datareportal.com/reports/digital-2026-vietnam). An older DataReportal TikTok ad-audience figure (40.9M, 2022) is not comparable — [DataReportal TikTok stats](https://datareportal.com/essential-tiktok-stats).
- TikTok recorded **9.3 million+ food-related posts in 2025** in Vietnam, and review content (dish and venue reviews) is a leading trend that lets users check real experiences before choosing — [Đại biểu Nhân dân: Ẩm thực Việt Nam trên TikTok](https://daibieunhandan.vn/am-thuc-viet-nam-tren-tiktok-ket-noi-tu-khong-gian-so-ra-doi-thuc-10431774.html).
- Academic study: TikTok's influence on young people's choice of dining location in Hanoi (data collected Mar–Jun 2024) — [VJOL / Tạp chí Kinh tế - Luật & Ngân hàng](https://vjol.info.vn/tckinhteluatvanganhang-hvnh/article/view/128350); [PDF, issue 286–287, Jan–Feb 2026](https://hvnh.edu.vn/medias/tapchi/vi/01.2026/system/archivedate/c7747fcc_3009.vi-%20S%E1%BB%91%20286.287-%20Th%C3%A1ng%201.2.2026-%20Nguy%E1%BB%85n%20L%C3%AA%20%C4%90%C3%ACnh%20Qu%C3%BD%20v%C3%A0%20c%E1%BB%99ng%20s%E1%BB%B1-%20%E1%BA%A2nh%20h%C6%B0%E1%BB%9Fng%20c%E1%BB%A7a%20MXH%20Tiktok.pdf) (findings not extracted).
- Restaurant owners face growing pressure from online reviews — [VnExpress International](https://e.vnexpress.net/news/life/trend/restaurant-owners-face-growing-pressure-from-online-reviews-5073473.html). Q&Me fast food: taste, convenient location and social interaction drive chain choice; average spend about VND144,500 per receipt (400 receipts, HCM/Hanoi) — [Q&Me fast food trends](https://qandme.net/en/report/fast-food-trends-in-vietnam-receipt-based-vietnam-market-research-insights.html); [The Investor](https://theinvestor.vn/vietnamese-fast-food-consumers-spend-average-55-per-visit-chicken-meals-dominate-d17967.html).
- **Luật Quảng cáo sửa đổi 2025 (Law 75/2025/QH15), effective 01/01/2026** — [Thư viện Pháp luật: full text](https://thuvienphapluat.vn/van-ban/Thuong-mai/Luat-Quang-cao-sua-doi-2025-so-75-2025-QH15-555035.aspx); summary per [LuatVietnam: 4 rules for KOLs from 01/01/2026](https://luatvietnam.vn/linh-vuc-khac/kols-quang-cao-san-pham-can-luu-y-04-quy-dinh-moi-tu-01-01-2026-883-106335-article.html):
  - New role: "người chuyển tải sản phẩm quảng cáo," an individual who directly advertises, introduces, recommends or endorses products online (Article 15a, added by clause 9, Article 1).
  - Obligations: accurate information with no exaggeration; clear, readable warnings; declaring and paying tax on ad income; providing contracts, product documents and ad content on inspection; liability for false or misleading ads (Article 19 prohibitions).
  - **Labeling**: sponsored content must carry clear identifiers (text, symbol, image or audio) so viewers recognize it as advertising, and it must be separated from ordinary posts. Viewers must be told the content is an ad ("Thông báo rõ ràng với khán giả rằng nội dung đang giới thiệu là quảng cáo"). The article cites Article 1 clause 16 and Article 23 clause 2.
  - **Verification**: check the advertiser and product documents. Only advertise products that have been verified, are understood, or have been personally used.
  - **Enforcement**: administrative or criminal sanctions, compensation to consumers, and **removal or blocking within 24 hours** at authorities' request. Fine amounts were not given in the article.
  - Businesses remain jointly responsible as well — [Brands Vietnam / REVU](https://www.brandsvietnam.com/congdong/topic/luat-quang-cao-ap-dung-tu-2026-influencer-marketing-can-luu-y); [Advertising Vietnam](https://advertisingvietnam.com/article/luat-quang-cao-ap-dung-tu-2026-doi-voi-influencer-marketing-p27549); [LuatVietnam: 7 new points](https://luatvietnam.vn/linh-vuc-khac/diem-moi-cua-luat-quang-cao-sua-doi-2025-883-102813-article.html).

### Inferences
- For scripts involving KOL/KOC or paid collaborations, the system should add a **mandatory ad-disclosure element** (on-screen "Quảng cáo"/"Hợp tác" text at the start and during the video, plus the platform's branded-content toggle) and a **claims check** (no exaggerated health or effect claims, required warnings). This matches TikTok's branded content policy.
- Vietnam F&B scripts should lean into **review-style formats** (honest dish review, price disclosure, "worth it?" verdicts), given that review content leads food TikTok in VN.
- Whether a restaurant's *own* account posting its own promo needs the same labeling as a KOL post is unclear from the sources. Flag this for legal review.

### Gaps
- Exact article wording and fine levels (a decree on administrative penalties) were not verified from the primary legal text. Verify on thuvienphapluat.vn or vbpl.vn.
- No Decision Lab or Q&Me survey specifically on TikTok and restaurant choice in Vietnam (2025–2026) was found. Findings from the Hanoi academic paper were not extracted.
- No Vietnam-specific posting-time or cadence data for F&B.
