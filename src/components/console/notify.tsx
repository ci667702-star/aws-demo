"use client";

/**
 * 콘솔 알림. 짧은 제목 + 필요하면 설명 목록과 이동 버튼을 보여 준다.
 * 콘솔 셸의 알림 표시줄(Flashbar, AWS 콘솔처럼 본문 위쪽)에 띄우고, 표시줄이 없는 화면에서는 sonner 토스트로 보여 준다.
 */
import { toast } from "sonner";
import { useFlashStore } from "./flash-store";

export type NotifyType = "success" | "error" | "info" | "warning";

export interface NotifyInput {
  type: NotifyType;
  title: string;
  /** 제목 아래 한 줄 설명 */
  description?: string;
  /** 추가로 알려 줄 내용 (목록으로 표시) */
  notes?: string[];
  /** 알림 안의 이동 버튼 (해시 경로) */
  action?: { label: string; href: string };
}

const DURATION: Record<NotifyType, number> = { success: 6000, info: 7000, warning: 9000, error: 12000 };

export function notify(input: NotifyInput): string | number {
  const flash = useFlashStore.getState();
  if (flash.hosts > 0) return flash.push(input, DURATION[input.type]);
  const hasBody = !!input.description || !!input.notes?.length;
  const description = hasBody ? (
    <div className="space-y-1">
      {input.description && <p>{input.description}</p>}
      {input.notes?.length ? (
        <ul className="list-disc space-y-0.5 pl-4">
          {input.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
    </div>
  ) : undefined;
  return toast[input.type](input.title, {
    description,
    duration: DURATION[input.type],
    action: input.action
      ? {
          label: input.action.label,
          onClick: () => {
            window.location.hash = input.action!.href.replace(/^#/, "");
          },
        }
      : undefined,
  });
}
