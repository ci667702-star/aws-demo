"use client";

/**
 * 콘솔 알림 표시줄(Flashbar)에 띄울 알림 목록.
 * AWS 콘솔처럼 본문 위쪽에 색 띠로 보여 주고, 정해진 시간이 지나면 사라진다 (마우스를 올리거나 포커스가 있으면 멈춘다).
 * Flashbar가 화면에 없으면(쉬운 모드 등) notify()는 sonner 토스트로 대신 보여 준다.
 */
import { create } from "zustand";
import type { NotifyInput } from "./notify";

export interface FlashItem extends NotifyInput {
  id: number;
  /** 사라질 때까지 남은 시간(ms) */
  remaining: number;
}

/** 한 번에 보여 줄 최대 개수 (넘으면 오래된 것부터 뺀다) */
export const FLASH_MAX = 4;

interface FlashState {
  items: FlashItem[];
  /** 화면에 붙어 있는 Flashbar 수 */
  hosts: number;
  push: (input: NotifyInput, duration: number) => number;
  dismiss: (id: number) => void;
  /** 시간이 흐른 만큼 남은 시간을 줄이고, 다 된 알림을 뺀다 */
  tick: (elapsed: number) => void;
  addHost: () => void;
  removeHost: () => void;
}

let seq = 0;

export const useFlashStore = create<FlashState>((set) => ({
  items: [],
  hosts: 0,
  push: (input, duration) => {
    const id = ++seq;
    // 새 알림이 맨 위에 온다
    set((s) => ({ items: [{ ...input, id, remaining: duration }, ...s.items].slice(0, FLASH_MAX) }));
    return id;
  },
  dismiss: (id) => set((s) => ({ items: s.items.filter((i) => i.id !== id) })),
  tick: (elapsed) =>
    set((s) => (s.items.length ? { items: s.items.map((i) => ({ ...i, remaining: i.remaining - elapsed })).filter((i) => i.remaining > 0) } : s)),
  addHost: () => set((s) => ({ hosts: s.hosts + 1 })),
  removeHost: () => set((s) => ({ hosts: Math.max(0, s.hosts - 1), items: s.hosts <= 1 ? [] : s.items })),
}));
