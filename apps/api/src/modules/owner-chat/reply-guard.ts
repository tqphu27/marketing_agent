/**
 * Catches a reply that copies the team's instructions: it shares runs of words with them. A reply that says the same in
 * other words is not caught; the instructions also tell the chat not to repeat them, and nothing in them is a secret of
 * the owner's or anyone else's.
 */
export type Secret = ReadonlySet<string>;

const wordsOf = (text: string) => text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const gramSize = 6;
/** Distinct runs a reply may share by chance with a long text of instructions. */
const sharedLimit = 3;

function grams(text: string) {
  const words = wordsOf(text);
  const found = new Set<string>();
  for (let at = 0; at + gramSize <= words.length; at += 1) found.add(words.slice(at, at + gramSize).join(' '));
  return found;
}

/** A sentence the instructions tell the team to say as it stands, so saying it copies nothing. */
export const noStrategyLine = 'mình chưa có chiến lược cho kênh, bạn trả lời giúp mấy câu thì kế hoạch sẽ sát hơn';

/** The same for the answer to "are you a person or a machine". */
export const aiLine = 'Mình là trợ lý AI của đội, không phải người thật';

export const secretGrams = (instructions: string): Secret =>
  new Set(instructions.split(noStrategyLine).flatMap((part) => part.split(aiLine)).flatMap((part) => [...grams(part)]));

export function copiesSecret(reply: string, secret: Secret) {
  let shared = 0;
  for (const run of grams(reply)) if (secret.has(run) && (shared += 1) >= sharedLimit) return true;
  return false;
}
