/**
 * 긴 설명을 "첫 문장 + 나머지"로 나눈다.
 * 화면에는 첫 문장만 보이고, 나머지는 각주(마우스를 올리거나 누르면 뜨는 풀이)로 옮겨 한 화면의 글 양을 줄인다.
 *
 * 문장 끝은 마침표 뒤에 공백이 오는 곳으로 본다. '…다.'처럼 끝나는 문장과 '…확인.', '…필요.'처럼 명사로 끝나는 개조식 문장을 모두 나눈다.
 * 10.0.0.0/16, v1.2 같은 숫자 속 마침표나 '예: a.b'는 뒤에 공백이 없고, '...'은 마침표가 이어지므로 나누지 않는다.
 * 개조식 설명은 마지막 문장에 마침표를 찍지 않으므로, 전체가 마침표로 끝나지 않으면 보이는 첫 문장에서도 마침표를 뺀다.
 */

/** 이 길이보다 짧은 설명은 문장이 여러 개여도 그대로 보여 준다 (한 줄에 들어가는 정도) */
export const BRIEF_MIN_LENGTH = 50;
/** 나머지가 이보다 짧으면 각주로 옮겨도 줄어드는 글이 거의 없으므로 나누지 않는다 */
const MIN_REST_LENGTH = 12;

const FIRST_SENTENCE = /^([\s\S]*?[^\s.]\.)\s+(\S[\s\S]*)$/u;

export interface BriefParts {
  head: string;
  /** 각주로 옮길 나머지 문장 (나누지 않으면 null) */
  rest: string | null;
}

export function splitBrief(text: string, minLength: number = BRIEF_MIN_LENGTH): BriefParts {
  const t = text.trim();
  if (t.length < minLength) return { head: t, rest: null };
  const m = FIRST_SENTENCE.exec(t);
  if (!m) return { head: t, rest: null };
  const rest = m[2].trim();
  if (rest.length < MIN_REST_LENGTH) return { head: t, rest: null };
  return { head: t.endsWith(".") ? m[1] : m[1].slice(0, -1), rest };
}
