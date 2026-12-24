'use client';

import type { ChatSubjectView } from '@campaign/shared';
import { useEffect, useRef } from 'react';
import { subjectKind } from './subject';

/** Jobs handed over from the chat box. Each opens what a button already does; none needs the chat's model. */
const commands = [
  { id: 'post', word: 'new', was: 'lên bài', hint: 'Làm một bài mới' },
  { id: 'research', word: 'research', was: 'tìm hiểu', hint: 'Tìm hiểu đối thủ, thị trường trên mạng' },
  { id: 'revise', word: 'edit', was: 'sửa', hint: 'Sửa bài đang chờ duyệt' },
] as const;
type Command = (typeof commands)[number];
export type ChatCommand = Command['id'];
export type ComposerOption = { type: 'command'; command: Command } | { type: 'subject'; item: ChatSubjectView };

/** Compared without accents or case. The Vietnamese words the commands first had still work, so "/len bai" is "/new". */
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

/** The command a message starts with and the words after it, or null for an ordinary message. */
export function commandIn(text: string): { id: ChatCommand; rest: string } | null {
  const words = /^\s*\/\s*(\S[\s\S]*)$/.exec(text)?.[1].trim().split(/\s+/);
  if (!words) return null;
  for (const { id, word, was } of commands) {
    for (const name of [word, was]) {
      const length = name.split(' ').length;
      if (plain(words.slice(0, length).join(' ')) === plain(name)) return { id, rest: words.slice(length).join(' ') };
    }
  }
  return null;
}

/** The "@..." being typed just before the caret. */
const mentionAt = (text: string, caret: number) => /(?:^|\s)@([^@\n]{0,40})$/.exec(text.slice(0, caret));

/** The text without the "@..." once something is picked: the chip above the box carries it. */
export function applyMention(text: string, caret: number) {
  const found = mentionAt(text, caret);
  if (!found) return { text, caret };
  const start = caret - found[1].length - 1;
  return { text: text.slice(0, start) + text.slice(caret).replace(/^\s/, ''), caret: start };
}

export function optionsFor(text: string, caret: number, subjects: ChatSubjectView[]): ComposerOption[] {
  const slash = /^\s*\/(.*)$/.exec(text);
  if (slash) {
    const typed = plain(slash[1].trim());
    return commands.filter(({ word, was }) => {
      const names = [plain(word), plain(was)];
      return names.some((name) => name.startsWith(typed)) && !names.includes(typed);
    }).map((command) => ({ type: 'command', command }));
  }
  const mention = mentionAt(text, caret);
  if (!mention) return [];
  const typed = plain(mention[1].trim());
  const found = subjects.filter((item) => plain(`${item.label} ${subjectKind(item)}`).includes(typed));
  // Nothing typed yet: a few of each, so a long list of posts does not hide the rest.
  const shown = typed ? found.slice(0, 20) : (['post', 'plan', 'item'] as const).flatMap((type) => found.filter((item) => item.type === type).slice(0, 5));
  return shown.map((item) => ({ type: 'subject', item }));
}

/** The list over the chat box. Focus stays in the box; the arrow keys move `active`. */
export function ComposerMenu({ id, label, options, active, onPick }: { id: string; label: string; options: ComposerOption[]; active: number; onPick: (option: ComposerOption) => void }) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return <ul ref={list} id={id} role="listbox" aria-label={label} className="ai-composer-menu">
    {options.map((option, index) => <li key={option.type === 'command' ? option.command.id : option.item.id} id={`${id}-${index}`} role="option" aria-selected={index === active}
      onPointerDown={(event) => event.preventDefault()} onClick={() => onPick(option)}>
      {option.type === 'command' ? <><span>/{option.command.word}</span><small>{option.command.hint}</small></> : <><span>{option.item.label}</span><small>{subjectKind(option.item)}</small></>}
    </li>)}
  </ul>;
}
