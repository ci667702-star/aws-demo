import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { Brief, Footnote } from "@/components/console/ui/footnote";
import { Dashboard } from "@/components/dashboard/dashboard";
import { sequentialIdGenerator, setIdGenerator } from "@/lib/engine/ids";
import { createEmptyProject } from "@/lib/project/factory";
import { createThreeTierSample } from "@/lib/project/samples";
import { useProjectStore } from "@/lib/store/project-store";
import { renderConsole, renderWithProviders, routerPush, seedStore } from "./ui-helpers";

beforeEach(() => {
  setIdGenerator(sequentialIdGenerator());
  routerPush.mockClear();
});

const setup = () => userEvent.setup({ pointerEventsCheck: 0 });

describe("각주: 마우스를 올리거나 누르면 덧붙인 설명이 뜬다", () => {
  it("마우스를 올리면 열리고 벗어나면 닫히며, 키보드로 눌러도 열고 닫는다", async () => {
    const user = setup();
    renderWithProviders(
      <p>
        본문 한 문장.
        <Footnote>덧붙인 설명입니다.</Footnote>
      </p>,
    );
    const marker = screen.getByRole("button", { name: "설명 더 보기" });
    expect(screen.queryByTestId("footnote-popover")).toBeNull();
    await user.hover(marker);
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("덧붙인 설명입니다.");
    await user.unhover(marker);
    await waitFor(() => expect(screen.queryByTestId("footnote-popover")).toBeNull());

    act(() => marker.focus());
    await user.keyboard("{Enter}");
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("덧붙인 설명입니다.");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByTestId("footnote-popover")).toBeNull());
  });

  it("표시를 줄 바꿈 없는 공백과 함께 줄이 바뀌지 않는 묶음에 넣어, 표시만 다음 줄로 떨어지지 않는다", () => {
    renderWithProviders(
      <p data-testid="text">
        마지막 낱말<Footnote>덧붙인 설명입니다.</Footnote>
      </p>,
    );
    const marker = screen.getByTestId("footnote");
    expect(marker.previousSibling?.nodeType).toBe(Node.TEXT_NODE);
    expect(marker.previousSibling?.textContent).toBe("\u00a0");
    expect(marker.parentElement).toHaveClass("whitespace-nowrap");
    // 묶음은 앞 글자 바로 뒤에 붙는다 (사이에 보통 공백이 있으면 그 자리에서 줄이 바뀔 수 있다)
    expect(marker.parentElement?.previousSibling?.textContent).toBe("마지막 낱말");
    // 보이는 글에는 영향이 없다
    expect(screen.getByTestId("text")).toHaveTextContent(/^마지막 낱말$/);
  });

  it("Brief는 첫 문장만 보이고 나머지를 각주에 넣는다", async () => {
    const user = setup();
    renderWithProviders(
      <p data-testid="text">
        <Brief text="VPC는 리소스를 시작할 수 있는 격리된 가상 네트워크입니다. 서브넷, 인터넷 게이트웨이, 경로는 VPC를 만든 뒤 직접 추가합니다." />
      </p>,
    );
    expect(screen.getByTestId("text")).toHaveTextContent(/^VPC는 리소스를 시작할 수 있는 격리된 가상 네트워크입니다\.$/);
    // 낱말 중간에서 줄을 바꾸지 않아, 마지막 낱말이 각주 표시와 함께 다음 줄로 간다
    expect(screen.getByTestId("text").firstElementChild).toHaveClass("break-keep");
    await user.click(screen.getByTestId("footnote"));
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("서브넷, 인터넷 게이트웨이, 경로는 VPC를 만든 뒤 직접 추가합니다.");
  });
});

describe("한 화면의 글 줄이기", () => {
  it("화면 제목 아래 긴 설명은 첫 문장만 보이고 나머지는 각주로 옮긴다", async () => {
    const p = createEmptyProject("설명 줄이기");
    seedStore([p]);
    const user = setup();
    renderConsole(p.id, "#/vpc/vpcs/create");
    const heading = await screen.findByRole("heading", { name: "VPC 생성", level: 1 });
    const header = heading.closest("div.space-y-1") as HTMLElement;
    const description = within(header).getByText(/^VPC는 리소스를 시작할 수 있는 격리된 가상 네트워크입니다\./);
    expect(description).not.toHaveTextContent("직접 추가합니다");
    await user.click(within(description).getByTestId("footnote"));
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("직접 추가합니다");
  });

  it("첫 화면 제목 아래의 '실제 AWS를 쓰지 않는다'는 안내는 각주로 접지 않고 늘 보인다", () => {
    seedStore([]);
    renderWithProviders(<Dashboard />);
    const header = screen.getByRole("heading", { name: "AWSP", level: 1 }).closest("div.space-y-1") as HTMLElement;
    expect(header).toHaveTextContent("실제 AWS 계정·자격 증명·요금을 쓰지 않으며, 모든 결과는 이 브라우저 안에서 계산되는 가상 결과입니다.");
    expect(within(header).queryByTestId("footnote")).toBeNull();
  });

  it("첫 화면은 따라하기 · 실습 문제 · 예시를 탭으로 나누고 카드 설명은 첫 문장만 보인다", async () => {
    seedStore([]);
    const user = setup();
    renderWithProviders(<Dashboard />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["따라하기 (7)", "실습 문제 (5)", "예시 구경하기 (5)"]);
    expect(screen.getByRole("tab", { name: "따라하기 (7)" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByTestId("lab-card")).toBeNull();

    const card = screen.getAllByTestId("topic-card").find((c) => c.textContent?.includes("첫 웹 서버 만들기"))!;
    expect(card).toHaveTextContent("VPC부터 EC2까지 직접 만들고 인터넷에서 접속되는지 확인합니다.");
    expect(card).not.toHaveTextContent("완료");
    await user.click(within(card).getByTestId("footnote"));
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("'완료'로 표시합니다");
    // 각주를 눌러도 따라하기가 시작되지 않는다 (카드의 시작 버튼과 겹치지 않음)
    expect(Object.keys(useProjectStore.getState().projects)).toHaveLength(0);
    expect(routerPush).not.toHaveBeenCalled();

    await user.click(screen.getByRole("tab", { name: "실습 문제 (5)" }));
    expect(screen.getAllByTestId("lab-card")).toHaveLength(5);
    expect(screen.queryAllByTestId("topic-card")).toHaveLength(0);
  });

  it("비용 화면은 리소스 자체에 비용이 없다고 가정한 줄을 한 줄로 접는다", async () => {
    const p = createThreeTierSample("비용 줄이기");
    seedStore([p]);
    const user = setup();
    renderConsole(p.id, "#/billing");
    const table = await screen.findByRole("table", { name: "비용 내역" });
    expect(within(table).queryByText("교육용 가정: 이 리소스 자체에는 비용이 없다고 가정합니다.")).toBeNull();
    const toggle = within(table).getByTestId("cost-free-toggle");
    expect(toggle).toHaveTextContent(/리소스 자체에 비용이 없다고 가정한 리소스 \d+개 보기/);
    expect(within(table).getByText(/NAT Gateway 사용 시간/)).toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(within(table).getAllByText("교육용 가정: 이 리소스 자체에는 비용이 없다고 가정합니다.").length).toBeGreaterThan(5);
  });

  it("역할 템플릿은 탭으로 나뉘고, 카드의 '왜 이렇게 나눌까?'와 할 수 있는 일은 펼치기 전에는 보이지 않는다", async () => {
    const p = createEmptyProject("역할 템플릿");
    seedStore([p]);
    const user = setup();
    renderConsole(p.id, "#/iam/templates");
    expect(await screen.findByRole("tab", { name: "1. 템플릿 고르기" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "2. 권한 비교·로그인" })).toBeInTheDocument();
    expect(screen.queryByTestId("capability-matrix")).toBeNull();

    const card = screen.getByTestId("template-card-network-admin");
    expect(card).not.toHaveTextContent("왜 이렇게 나눌까?");
    expect(card).not.toHaveTextContent("할 수 없는 일");
    await user.click(within(card).getByRole("button", { name: "네트워크 관리자: 왜 이렇게 나눌까?" }));
    expect(await screen.findByTestId("footnote-popover")).toHaveTextContent("왜 이렇게 나눌까?");
    await user.click(within(card).getByRole("button", { name: /할 수 있는 일 · 정책 보기/ }));
    expect(card).toHaveTextContent("할 수 없는 일");
    expect(card).toHaveTextContent("정책 문서 (School-NetworkAdmin)");

    // 표 탭은 눌러서 본다
    await user.click(screen.getByRole("tab", { name: "2. 권한 비교·로그인" }));
    expect(screen.getByTestId("capability-matrix")).toBeInTheDocument();
  });

  it("콘솔 홈은 다음에 할 단계의 설명만 펼쳐 두고, 서비스 카드는 이름과 개수만 보인다", async () => {
    const p = createEmptyProject("콘솔 홈");
    seedStore([p]);
    renderConsole(p.id, "#/");
    const steps = await screen.findAllByRole("listitem");
    const stepList = steps[0].closest("ol") as HTMLElement;
    const next = within(stepList).getByRole("link", { current: "step" });
    expect(next).toHaveTextContent("1. VPC 만들기");
    expect(next).toHaveTextContent("주소 범위");
    // 나머지 단계는 제목만 보인다 (설명은 마우스를 올리면 뜬다)
    const subnet = within(stepList).getByRole("link", { name: /2\. 서브넷 만들기/ });
    expect(subnet).toHaveTextContent(/^2\. 서브넷 만들기$/);

    const services = screen.getByRole("heading", { name: "서비스", level: 2 }).closest("section") as HTMLElement;
    expect(within(services).getByRole("link", { name: /네트워크 \(VPC\)/ })).toHaveTextContent(/^네트워크 \(VPC\)$/);
  });
});
