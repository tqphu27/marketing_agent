import { aiTaskOf, promptKeyOf, type AiTaskKey, type KnowledgeRef } from '@campaign/shared';
import { defaultPrompts } from './prompt-defaults';

/**
 * Blocks that are the same for every call with the same knowledge versions. They form the cached `system` part; every
 * other block (the brand, the post, the conversation) goes in the prompt, so the cache does not miss per post.
 */
const stable = (name: string) => name === 'rules' || name === 'tools' || name.startsWith('knowledge:');

export type BuiltPrompt = {
  system: string;
  prompt: string;
  /** Blocks that had content, in the order they appear. */
  reads: string[];
  /** `prompt.<task>@v<version>`, or `@default` when no version is in use and the built-in text stood in. */
  promptVersion: string;
  /** The instructions' knowledge item, for the run's refs; null with the built-in text. */
  promptRef: KnowledgeRef | null;
};

const block = (name: string, text: string) => `<${name}>\n${text}\n</${name}>`;

/**
 * The one place data becomes a prompt (plan section 9.6). Blocks come in the order the task declares them, which runs
 * from what changes least to what changes most; each block's text must itself be deterministic (no clock, fixed key
 * order), so the same input always gives the same prompt, byte for byte.
 *
 * `instructions` are the task's `prompt.<task>` item as resolved for the brand; they open the `rules` block.
 */
export function buildPrompt(
  task: AiTaskKey,
  instructions: { text: string; ref: KnowledgeRef } | undefined,
  blocks: Partial<Record<string, string | null>>,
  ask: string,
): BuiltPrompt {
  const fallback = defaultPrompts[task];
  if (!instructions && !fallback) throw new Error(`Việc ${task} chưa có lời dặn.`);
  const head = instructions?.text ?? fallback!.text;
  const filled: Partial<Record<string, string | null>> = { ...blocks, rules: [head, blocks.rules].filter(Boolean).join('\n\n') };
  const reads = aiTaskOf(task).reads.filter((name) => (filled[name] ?? '').trim().length > 0);
  const unknown = Object.keys(blocks).filter((name) => !aiTaskOf(task).reads.includes(name) && (blocks[name] ?? '').trim());
  if (unknown.length) throw new Error(`Việc ${task} không khai báo đọc ${unknown.join(', ')}.`);
  const render = (names: string[]) => names.map((name) => block(name, filled[name]!.trim())).join('\n\n');
  return {
    system: render(reads.filter(stable)),
    prompt: [render(reads.filter((name) => !stable(name))), ask].filter(Boolean).join('\n\n'),
    reads,
    promptVersion: instructions ? `${instructions.ref.key}@v${instructions.ref.version}` : `${promptKeyOf(task)}@default`,
    promptRef: instructions?.ref ?? null,
  };
}
