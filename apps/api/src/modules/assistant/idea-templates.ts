import type { IdeaSuggestion } from '@campaign/shared';

/**
 * Ready angles for a post about one dish, used when no model picks one. They claim nothing about the shop (no "handmade", no "since 1990"): each opens a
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

/** "Bánh cuốn" reads "bánh cuốn" inside a sentence; "BBQ" stays as it is. */
export const dishInSentence = (name: string) => (/^\p{Lu}(?!\p{Lu})/u.test(name) ? name.charAt(0).toLocaleLowerCase('vi-VN') + name.slice(1) : name);

export const templateIdeas = (dish: string, channelType: string) => templates.map((make) => make(dish, channelType === 'personal' ? 'mình' : 'quán'));
