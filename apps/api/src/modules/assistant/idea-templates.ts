import { ideaAngles, type IdeaAngle, type IdeaSuggestion, type ItemKind } from '@campaign/shared';

/**
 * Ready ideas for a post about one dish, one per angle in the order of `ideaAngles`, used when no model picks one. They claim nothing about the shop (no "handmade", no "since 1990"): each opens a
 * question whose answer is the true story the team asks the owner for after the plan is approved.
 */
const templates: readonly ((dish: string, we: string) => IdeaSuggestion)[] = [
  (dish, we) => ({ topic: `Vì sao ${we} chọn làm ${dish}?`, keyMessage: `Có một lý do thật để ${we} chọn làm ${dish}.` }),
  (dish, we) => ({ topic: `Công đoạn ${we} để tâm nhất khi làm ${dish}`, keyMessage: `Khi làm ${dish}, có một công đoạn ${we} luôn để tâm.` }),
  (dish, we) => ({ topic: `Vị khách ${we} nhớ mãi khi gọi ${dish}`, keyMessage: `Mỗi phần ${dish} có thể là một câu chuyện giữa ${we} và khách.` }),
  (dish, we) => ({ topic: `Lần đầu ${we} làm ${dish}`, keyMessage: `Ai làm ${dish} cũng có một lần đầu đáng nhớ.` }),
  (dish) => ({ topic: `Phía sau một phần ${dish}`, keyMessage: `Phía sau một phần ${dish} là công việc thật của người làm.` }),
  (dish, we) => ({ topic: `Điều ${we} học được từ khách ăn ${dish}`, keyMessage: `Lời góp ý của khách giúp ${we} hiểu ${dish} hơn.` }),
];

/** The same for anything that is not cooked and eaten. */
const openTemplates: typeof templates = [
  (item, we) => ({ topic: `Vì sao ${we} bắt đầu với ${item}?`, keyMessage: `Có một lý do thật để ${we} bắt đầu với ${item}.` }),
  (item, we) => ({ topic: `Điều ${we} để tâm nhất về ${item}`, keyMessage: `Với ${item}, có một điều ${we} luôn để tâm.` }),
  (item, we) => ({ topic: `Người ${we} nhớ mãi khi nhắc tới ${item}`, keyMessage: `Phía sau ${item} là chuyện giữa ${we} và những người thật.` }),
  (item, we) => ({ topic: `Lần đầu ${we} làm việc với ${item}`, keyMessage: `Ai đến với ${item} cũng có một lần đầu đáng nhớ.` }),
  (item) => ({ topic: `Phía sau ${item}`, keyMessage: `Phía sau ${item} là công việc thật của người làm.` }),
  (item, we) => ({ topic: `Câu hỏi ${we} hay gặp về ${item}`, keyMessage: `Một câu hỏi quen thuộc giúp ${we} hiểu ${item} hơn.` }),
];

/** "Bánh cuốn" reads "bánh cuốn" inside a sentence; "BBQ" stays as it is. */
export const dishInSentence = (name: string) => (/^\p{Lu}(?!\p{Lu})/u.test(name) ? name.charAt(0).toLocaleLowerCase('vi-VN') + name.slice(1) : name);

/** "chè bưởi", or "món này" and the like for a name that may not be said as it is. */
export const unnamedItem: Record<ItemKind, string> = { dish: 'món này', product: 'sản phẩm này', service: 'dịch vụ này', topic: 'chủ đề này' };

export const templateIdeas = (item: string, kind: ItemKind, channelType: string): (IdeaSuggestion & { angle: IdeaAngle })[] =>
  (kind === 'dish' ? templates : openTemplates).map((make, index) => ({ ...make(item, channelType === 'personal' ? 'mình' : kind === 'dish' ? 'quán' : 'đội mình'), angle: ideaAngles[index] }));
