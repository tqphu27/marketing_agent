import { Injectable } from '@nestjs/common';
import {
  missingVideoMaterialSchema, videoCaptionSchema, videoEditSpecSchema, videoFactsSchema, videoPlanSchema, videoScriptSchema,
  type VideoCaption, type VideoEditSpec, type VideoFacts, type VideoPlan, type VideoScript,
} from '@campaign/shared';
import type { GenerationJobKind } from '@prisma/client';

export type VideoContext = {
  plan: VideoPlan;
  facts: VideoFacts;
  material: { id: string; text: string } | null;
  script: VideoScript | null;
};

const price = (value: number) => `${new Intl.NumberFormat('vi-VN').format(value)} đồng`;
const visit = (facts: VideoFacts) => `Ghé ${facts.address} thử ${facts.dish} giá ${price(facts.priceVnd)} nhé.`;
const hook = (facts: VideoFacts) => `Bạn có tò mò vì sao quán giữ cách làm ${facts.dish.toLowerCase()} này không?`;
const story = (context: VideoContext) => `Mình là ${context.plan.personaName}. ${context.material?.text ?? ''}`;
const caption = (context: VideoContext) => `${context.plan.keyMessage}\n\n${visit(context.facts)}`;

/** One local playbook for the F&B demo. Its outputs go through the same checks as any future generator. */
@Injectable()
export class VideoGenerator {
  generate(kind: GenerationJobKind, context: VideoContext): unknown {
    switch (kind) {
      case 'plan_draft': return context.plan;
      case 'script_write': {
        if (!context.material) return { insufficient_material: { missing: ['story'], reason: 'Cần câu chuyện thật của quán.' } };
        return {
          keyMessage: context.plan.keyMessage, personaName: context.plan.personaName,
          materialRefs: [context.material.id], facts: context.facts,
          beats: [
            { section: 'hook', seconds: 3, line: hook(context.facts) },
            { section: 'story', seconds: 20, line: story(context) },
            { section: 'visit', seconds: 7, line: visit(context.facts) },
          ],
        } satisfies VideoScript;
      }
      case 'caption_write': return { caption: caption(context), hashtags: ['#BepViet', '#ChuyenCuaQuan'] } satisfies VideoCaption;
      case 'edit_spec_write': {
        if (!context.script) throw new Error('Kịch bản phải được lưu trước khi lên shot list.');
        return {
          shots: [
            { description: 'Cận cảnh món vừa ra bếp.', onScreen: context.facts.dish, seconds: context.script.beats[0].seconds },
            { description: 'Quay nhân vật kể chuyện tại quán và xen cảnh thao tác trong bếp.', onScreen: context.plan.personaName, seconds: context.script.beats[1].seconds },
            { description: 'Đặt món lên bàn, giữ chữ địa chỉ đến hết cảnh.', onScreen: context.facts.address, seconds: context.script.beats[2].seconds },
          ],
        } satisfies VideoEditSpec;
      }
    }
  }
}

type Result =
  | { status: 'passed'; output: VideoPlan | VideoScript | VideoCaption | VideoEditSpec }
  | { status: 'needs_input'; rule: 'story'; detail: string }
  | { status: 'failed'; rule: 'schema' | 'hard_rule' | 'fact_match'; detail: string };

const invalid = (rule: Extract<Result, { status: 'failed' }>['rule'], detail: string): Result => ({ status: 'failed', rule, detail });
const pass = (output: Extract<Result, { status: 'passed' }>['output']): Result => ({ status: 'passed', output });

// In the demo, price and location are rendered from typed facts in dedicated slots. A story is
// quoted from the owner and must not introduce separate prices, phone numbers or street addresses.
// JavaScript's \b only knows ASCII letters, so word ends are written with Unicode classes.
const wordEnd = String.raw`(?![\p{L}\p{N}])`;
// "đường 50%" is a sugar level in drink orders, not a street.
const notPercent = String.raw`(?![\d.,]*\s*%)`;
const contactOrPrice = new RegExp([
  String.raw`\d[\d., ]*\s*(?:₫|đồng|vnd|k|nghìn|ngàn)${wordEnd}`,
  String.raw`(?<![\p{L}\p{N}])0\d{8,10}(?!\d)`,
  String.raw`(?:địa chỉ|số nhà|tại số|ở số|đường|phố|hẻm|ngõ)\s*\d${notPercent}`,
  String.raw`\d+\s+(?:đường|phố|hẻm|ngõ)${wordEnd}`,
].join('|'), 'iu');
export const hasContactOrPrice = (text: string) => contactOrPrice.test(text.normalize('NFC'));

export function checkVideoOutput(kind: GenerationJobKind, raw: unknown, context: VideoContext): Result {
  switch (kind) {
    case 'plan_draft': {
      const parsed = videoPlanSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Kế hoạch thiếu trường bắt buộc.');
      if (JSON.stringify(parsed.data) !== JSON.stringify(videoPlanSchema.parse(context.plan))) {
        return invalid('hard_rule', 'Bài trong kế hoạch phải bám đúng ý tưởng được chọn.');
      }
      return pass(parsed.data);
    }
    case 'script_write': {
      const missing = missingVideoMaterialSchema.safeParse(raw);
      if (missing.success) {
        return context.material
          ? invalid('hard_rule', 'Câu chuyện đã có xác nhận trong hồ sơ quán.')
          : { status: 'needs_input', rule: 'story', detail: missing.data.insufficient_material.reason };
      }
      const parsed = videoScriptSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Kịch bản thiếu cảnh hoặc tham chiếu chất liệu.');
      const script = parsed.data;
      const duration = script.beats.reduce((sum, beat) => sum + beat.seconds, 0);
      if (script.beats.map((beat) => beat.section).join() !== 'hook,story,visit' || script.beats[0].seconds !== 3 || duration < 25 || duration > 35) {
        return invalid('hard_rule', 'Kịch bản cần hook 3 giây và tổng thời lượng 25–35 giây.');
      }
      if (script.keyMessage !== context.plan.keyMessage || script.personaName !== context.plan.personaName ||
          script.materialRefs[0] !== context.material?.id || script.beats[1].line !== story(context)) {
        return invalid('hard_rule', 'Thông điệp, người kể và câu chuyện phải khớp với kế hoạch và chất liệu đã xác nhận.');
      }
      if (JSON.stringify(script.facts) !== JSON.stringify(videoFactsSchema.parse(context.facts)) ||
          script.beats[0].line !== hook(context.facts) || script.beats[2].line !== visit(context.facts) ||
          hasContactOrPrice(context.material.text)) {
        return invalid('fact_match', 'Tên món, giá và địa chỉ phải khớp hồ sơ quán.');
      }
      return pass(script);
    }
    case 'caption_write': {
      const parsed = videoCaptionSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Caption hoặc hashtag vượt giới hạn.');
      if (parsed.data.caption !== caption(context)) return invalid('fact_match', 'Caption phải giữ thông điệp và dữ kiện trong kịch bản.');
      return pass(parsed.data);
    }
    case 'edit_spec_write': {
      const parsed = videoEditSpecSchema.safeParse(raw);
      if (!parsed.success) return invalid('schema', 'Brief quay và dựng thiếu cảnh.');
      const shots = parsed.data.shots;
      if (!context.script || shots.some((shot, index) => shot.seconds !== context.script?.beats[index].seconds)) {
        return invalid('hard_rule', 'Thời lượng các cảnh quay phải khớp kịch bản.');
      }
      if (shots[0].onScreen !== context.facts.dish || shots[1].onScreen !== context.plan.personaName ||
          shots[2].onScreen !== context.facts.address || shots.some((shot) => hasContactOrPrice(shot.description))) {
        return invalid('fact_match', 'Thông tin trên brief quay và dựng phải khớp kịch bản.');
      }
      return pass(parsed.data);
    }
  }
}
