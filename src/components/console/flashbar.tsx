"use client";

/**
 * AWS 콘솔의 Flashbar처럼 본문 위쪽에 붙는 알림 표시줄.
 * 리소스를 만들거나 바꾼 결과, 경보 상태 변화를 색 띠(성공·오류·경고·정보)로 보여 준다.
 * 스크롤해도 위쪽에 남고, 정해진 시간이 지나면 사라지며, 마우스를 올리거나 키보드 포커스가 있는 동안은 사라지지 않는다.
 */
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "cn";
import { useEffect, useRef } from "react";
import { useFlashStore, type FlashItem } from "./flash-store";
import type { NotifyType } from "./notify";

const TONE: Record<NotifyType, { box: string; button: string; icon: typeof Info; label: string }> = {
  success: { box: "bg-aws-flash-success text-white", button: "border-white/80 hover:bg-white/15", icon: CheckCircle2, label: "성공" },
  error: { box: "bg-aws-flash-error text-white", button: "border-white/80 hover:bg-white/15", icon: XCircle, label: "오류" },
  info: { box: "bg-aws-flash-info text-white", button: "border-white/80 hover:bg-white/15", icon: Info, label: "정보" },
  warning: { box: "bg-aws-flash-warning text-[#0f141a]", button: "border-[#0f141a]/70 hover:bg-black/10", icon: AlertTriangle, label: "경고" },
};

/** 남은 시간을 줄이는 간격 */
const TICK_MS = 250;

export function Flashbar({ className }: { className?: string }) {
  const items = useFlashStore((s) => s.items);
  const empty = items.length === 0;
  const ref = useRef<HTMLElement>(null);
  const hovered = useRef(false);

  useEffect(() => {
    const { addHost, removeHost } = useFlashStore.getState();
    addHost();
    return removeHost;
  }, []);

  useEffect(() => {
    if (empty) {
      // 알림이 모두 사라지면 표시줄 높이가 0이 되어 pointerleave가 오지 않을 수 있다
      hovered.current = false;
      return;
    }
    let last = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      const elapsed = now - last;
      last = now;
      // 마우스를 올렸거나 키보드 포커스가 알림 안에 있으면 시간을 멈춘다.
      // 포커스는 매번 실제 위치로 확인한다 (포커스가 있던 버튼이 닫혀 사라지면 blur 이벤트가 오지 않을 수 있다)
      if (hovered.current || ref.current?.contains(document.activeElement)) return;
      useFlashStore.getState().tick(elapsed);
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [empty]);

  return (
    <section
      ref={ref}
      aria-label="알림"
      aria-live="polite"
      data-testid="console-flashbar"
      // 알림이 있을 때는 위쪽 여백도 페이지 색으로 채워, 스크롤된 본문이 상단 메뉴와 알림 사이로 비치지 않게 한다
      className={cn("sticky top-[52px] z-[35]", !empty && "bg-aws-page pt-3", className)}
      onPointerEnter={() => {
        hovered.current = true;
      }}
      onPointerLeave={() => {
        hovered.current = false;
      }}
    >
      {!empty && (
        <ul className="space-y-2">
          {items.map((item) => (
            <FlashMessage key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function FlashMessage({ item }: { item: FlashItem }) {
  const tone = TONE[item.type];
  const Icon = tone.icon;
  const dismiss = () => useFlashStore.getState().dismiss(item.id);
  const hasAction = !!item.action;
  return (
    // 좁은 화면에서는 이동 버튼을 글 아래로 내려 글이 좁은 기둥에 갇히지 않게 하고, 넓은 화면에서는 오른쪽에 둔다
    <li
      className={cn(
        "grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 rounded-xl px-4 py-2.5 text-[14px] shadow-md",
        hasAction && "sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]",
        tone.box,
      )}
      data-testid="flash-message"
      data-type={item.type}
    >
      <Icon className="col-start-1 row-start-1 mt-0.5 size-[18px]" role="img" aria-label={tone.label} />
      <div className="col-start-2 row-start-1 break-keep break-words">
        <p className="font-bold">{item.title}</p>
        {item.description && <p className="mt-0.5">{item.description}</p>}
        {item.notes?.length ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {item.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        ) : null}
      </div>
      {item.action && (
        <button
          type="button"
          className={cn(
            "col-start-2 row-start-2 justify-self-start rounded-full border-2 px-3 py-1 text-[13px] font-bold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current sm:col-start-3 sm:row-start-1",
            tone.button,
          )}
          onClick={() => {
            window.location.hash = item.action!.href.replace(/^#/, "");
            dismiss();
          }}
        >
          {item.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="알림 닫기"
        className={cn(
          "col-start-3 row-start-1 -mr-1 inline-flex size-7 items-center justify-center rounded-full hover:bg-black/10 focus-visible:outline-2 focus-visible:outline-current",
          hasAction && "sm:col-start-4",
        )}
      >
        <X className="size-4" aria-hidden />
      </button>
    </li>
  );
}
