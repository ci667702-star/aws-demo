/**
 * 긴 설명을 "첫 문장 + 나머지"로 나눈다.
 * 화면에는 첫 문장만 보이고, 나머지는 각주(마우스를 올리거나 누르면 뜨는 풀이)로 옮겨 한 화면의 글 양을 줄인다.
 *
 * 문장 끝은 '…다.', '…요.', '…음.', '…함.', '…됨.', '…임.', '…).' 뒤에 공백이 오는 곳으로 본다.
 * 10.0.0.0/16, v1.2 같은 숫자 속 마침표나 '예: a.b'는 뒤에 공백이 없으므로 나누지 않는다.
 */

/** 이 길이보다 짧은 설명은 문장이 여러 개여도 그대로 보여 준다 (한 줄에 들어가는 정도) */
export const BRIEF_MIN_LENGTH = 50;
/** 나머지가 이보다 짧으면 각주로 옮겨도 줄어드는 글이 거의 없으므로 나누지 않는다 */
const MIN_REST_LENGTH = 12;

const FIRST_SENTENCE = /^([\s\S]+?(?:다|요|음|함|됨|임|\))\.)\s+(\S[\s\S]*)$/u;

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
  return { head: m[1], rest };
}
