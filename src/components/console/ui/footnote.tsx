"use client";

/**
 * 각주: 나무위키 각주처럼 글 끝의 작은 표시에 마우스를 올리면(데스크톱) 또는 누르면(터치·키보드) 덧붙인 설명이 뜬다.
 * 화면에는 꼭 필요한 첫 문장만 남기고 나머지 설명을 각주로 옮겨 한 화면의 글 양을 줄이는 데 쓴다.
 * 표시가 버튼이므로 링크·버튼·<label> 안에는 넣지 않는다.
 */
import { Info } from "lucide-react";
import { cn } from "cn";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { splitBrief } from "@/lib/ui/brief";

/**
 * 마우스를 올리면 잠깐 뒤 열리고 벗어나면 닫히는 팝오버 상태.
 * 마우스로 이미 열린 것을 누르면 닫지 않고, 터치·키보드는 누를 때마다 열고 닫는다. 풀이 위로 마우스를 옮겨도 닫히지 않는다.
 */
export function useHoverPopover() {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | null>(null);
  const pointer = useRef<string>("");
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const later = (next: boolean, ms: number) => {
    clear();
    timer.current = window.setTimeout(() => setOpen(next), ms);
  };
  const onLeave = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse") later(false, 150);
  };
  return {
    open,
    setOpen,
    triggerProps: {
      onPointerEnter: (e: React.PointerEvent) => {
        if (e.pointerType === "mouse") later(true, 200);
      },
      onPointerLeave: onLeave,
      onPointerDown: (e: React.PointerEvent) => {
        pointer.current = e.pointerType;
      },
      onClick: (e: React.MouseEvent) => {
        e.preventDefault();
        clear();
        setOpen((o) => (pointer.current === "mouse" ? true : !o));
        pointer.current = "";
      },
    },
    contentProps: { onPointerEnter: clear, onPointerLeave: onLeave },
  };
}

/** 풀이 상자 (용어 풀이와 각주가 같은 모양을 쓴다). 한국어는 낱말 중간에서 줄을 바꾸지 않는다 */
export const HOVER_NOTE_CLASS =
  "z-[80] w-max max-w-[min(88vw,22rem)] rounded-lg border bg-popover px-3 py-2 text-[13px] leading-relaxed break-keep break-words text-popover-foreground shadow-lg outline-none";

export function Footnote({ children, label = "설명 더 보기", className }: { children: React.ReactNode; label?: string; className?: string }) {
  const { open, setOpen, triggerProps, contentProps } = useHoverPopover();
  return (
    // 줄 바꿈 없는 공백과 표시를 줄이 바뀌지 않는 한 덩어리로 묶는다. 앞 글자와 공백 사이에서도 줄이 바뀌지 않으므로
    // 표시는 늘 앞 글자와 같은 줄에 남는다 (공백만으로는 Chrome이 버튼 앞에서 줄을 바꿔 표시만 떨어졌다)
    <span className="whitespace-nowrap">
      {"\u00a0"}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={label}
            {...triggerProps}
            className={cn(
              // 글자 위쪽에 붙는 작은 표시. 누르기 쉽도록 보이는 크기보다 넓게 눌린다
              "relative z-10 mr-0.5 inline-flex size-4 cursor-help items-center justify-center rounded-full align-super text-aws-link after:absolute after:-inset-1.5 hover:bg-aws-info-bg focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-aws-focus",
              open && "bg-aws-info-bg",
              className,
            )}
            data-testid="footnote"
          >
            <Info className="size-3.5" aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content side="top" align="start" sideOffset={6} collisionPadding={12} onOpenAutoFocus={(e) => e.preventDefault()} {...contentProps} className={HOVER_NOTE_CLASS} data-testid="footnote-popover">
            {children}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </span>
  );
}

/**
 * 긴 설명은 첫 문장만 보이고 나머지는 각주로 옮긴다 (짧으면 그대로).
 * 낱말 단위로 줄을 바꿔(break-keep), 줄이 바뀔 때 마지막 낱말이 통째로 각주 표시와 함께 다음 줄로 간다 ("줍니/다."처럼 갈라지지 않는다).
 */
export function Brief({ text, minLength }: { text: string; minLength?: number }) {
  const { head, rest } = splitBrief(text, minLength);
  return (
    <span className="break-keep">
      {head}
      {rest && <Footnote>{rest}</Footnote>}
    </span>
  );
}

/** 설명이 글자열이면 Brief로 줄이고, 링크 등이 섞인 요소면 그대로 둔다 */
export function briefNode(node: React.ReactNode): React.ReactNode {
  return typeof node === "string" ? <Brief text={node} /> : node;
}
