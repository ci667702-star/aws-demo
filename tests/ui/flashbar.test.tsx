import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useFlashStore } from "@/components/console/flash-store";
import { Flashbar } from "@/components/console/flashbar";
import { notify } from "@/components/console/notify";
import { sequentialIdGenerator, setIdGenerator } from "@/lib/engine/ids";
import { createEmptyProject } from "@/lib/project/factory";
import { renderConsole, renderWithProviders, seedStore } from "./ui-helpers";

beforeEach(() => {
  setIdGenerator(sequentialIdGenerator());
});

afterEach(() => {
  vi.useRealTimers();
});

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

describe("콘솔 알림 표시줄(Flashbar)", () => {
  it("콘솔 셸에 붙어 있으면 notify()가 토스트 대신 본문 위쪽 알림 표시줄에 띄운다", async () => {
    const p = createEmptyProject("알림 테스트");
    seedStore([p]);
    renderConsole(p.id, "#/");
    expect(await screen.findByRole("heading", { name: "콘솔 홈", level: 1 })).toBeInTheDocument();
    act(() => {
      notify({ type: "success", title: "VPC 생성 완료", notes: ["기본 라우팅 테이블 함께 생성"] });
    });
    const bar = screen.getByTestId("console-flashbar");
    const message = within(bar).getByTestId("flash-message");
    expect(message).toHaveAttribute("data-type", "success");
    expect(message).toHaveTextContent("VPC 생성 완료");
    expect(message).toHaveTextContent("기본 라우팅 테이블 함께 생성");
    // 토스트로는 띄우지 않는다
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
  });

  it("닫기 버튼으로 바로 닫고, 이동 버튼은 해당 화면으로 보낸 뒤 닫는다", async () => {
    const user = setup();
    renderWithProviders(<Flashbar />);
    act(() => {
      notify({ type: "error", title: "작업을 완료할 수 없습니다", description: "권한 없음" });
      notify({ type: "warning", title: "경보 상태", action: { label: "경보 보기", href: "#/cloudwatch/alarms/alarm-1" } });
    });
    const messages = screen.getAllByTestId("flash-message");
    // 새 알림이 위에 온다
    expect(messages.map((m) => m.dataset.type)).toEqual(["warning", "error"]);

    await user.click(within(messages[1]).getByRole("button", { name: "알림 닫기" }));
    expect(screen.getAllByTestId("flash-message")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "경보 보기" }));
    expect(window.location.hash).toBe("#/cloudwatch/alarms/alarm-1");
    expect(screen.queryByTestId("flash-message")).toBeNull();
  });

  it("정해진 시간이 지나면 사라지고, 마우스를 올린 동안은 사라지지 않는다", () => {
    vi.useFakeTimers();
    renderWithProviders(<Flashbar />);
    act(() => {
      notify({ type: "success", title: "저장 완료" });
    });
    const bar = screen.getByTestId("console-flashbar");
    // 마우스를 올린 동안은 시간이 흘러도 남아 있다
    fireEvent.pointerEnter(bar);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId("flash-message")).toHaveTextContent("저장 완료");
    fireEvent.pointerLeave(bar);
    // 성공 알림은 6초 뒤 사라진다
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByTestId("flash-message")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_500);
    });
    expect(screen.queryByTestId("flash-message")).toBeNull();
  });

  it("알림 표시줄이 없는 화면에서는 sonner 토스트로 보여 준다", async () => {
    renderWithProviders(<p>표시줄 없는 화면</p>);
    expect(useFlashStore.getState().hosts).toBe(0);
    act(() => {
      notify({ type: "info", title: "토스트로 보이는 알림" });
    });
    expect(await screen.findByText("토스트로 보이는 알림")).toBeInTheDocument();
    expect(useFlashStore.getState().items).toEqual([]);
  });

  it("한 번에 최대 4개까지만 보여 주고 오래된 것부터 뺀다", () => {
    renderWithProviders(<Flashbar />);
    act(() => {
      for (let i = 1; i <= 6; i++) notify({ type: "info", title: `알림 ${i}` });
    });
    const titles = screen.getAllByTestId("flash-message").map((m) => m.textContent);
    expect(titles).toHaveLength(4);
    expect(titles[0]).toContain("알림 6");
    expect(titles[3]).toContain("알림 3");
  });
});
