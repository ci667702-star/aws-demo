import { describe, expect, it } from "vitest";
import { estimateCost, isNoCostLine, NO_COST_NOTE } from "@/lib/engine/cost-engine";
import { createThreeTierSample } from "@/lib/project/samples";
import { splitBrief } from "@/lib/ui/brief";

describe("긴 설명 줄이기 (첫 문장 + 각주)", () => {
  it("첫 문장에서 나누고 나머지는 각주로 보낸다", () => {
    expect(splitBrief("VPC는 리소스를 시작할 수 있는 격리된 가상 네트워크입니다. 서브넷, 인터넷 게이트웨이, 경로는 VPC를 만든 뒤 직접 추가합니다.")).toEqual({
      head: "VPC는 리소스를 시작할 수 있는 격리된 가상 네트워크입니다.",
      rest: "서브넷, 인터넷 게이트웨이, 경로는 VPC를 만든 뒤 직접 추가합니다.",
    });
  });

  it("세 문장 이상이면 나머지 문장을 모두 각주로 보낸다", () => {
    const { head, rest } = splitBrief("첫 문장입니다. 둘째 문장은 조금 깁니다. 셋째 문장도 각주로 가야 합니다.", 0);
    expect(head).toBe("첫 문장입니다.");
    expect(rest).toBe("둘째 문장은 조금 깁니다. 셋째 문장도 각주로 가야 합니다.");
  });

  it("짧은 설명은 문장이 둘이어도 그대로 둔다", () => {
    expect(splitBrief("둘 다 나중에 바꿀 수 있습니다. 걱정 마세요.")).toEqual({ head: "둘 다 나중에 바꿀 수 있습니다. 걱정 마세요.", rest: null });
  });

  it("주소·버전 속 마침표에서는 나누지 않는다", () => {
    const text = "내 전용 네트워크의 주소 범위(예: 10.0.0.0/16)를 정하고, 그 안에 서브넷을 v1.2 규칙대로 나눕니다. 나중에 바꿀 수 없으니 넉넉하게 잡으세요.";
    expect(splitBrief(text)).toEqual({
      head: "내 전용 네트워크의 주소 범위(예: 10.0.0.0/16)를 정하고, 그 안에 서브넷을 v1.2 규칙대로 나눕니다.",
      rest: "나중에 바꿀 수 없으니 넉넉하게 잡으세요.",
    });
  });

  it("괄호로 끝나는 문장도 문장 끝으로 본다", () => {
    const { head, rest } = splitBrief("DB 암호·API 키 같은 비밀 값을 코드 밖에 두고, 권한이 있는 애플리케이션만 읽게 합니다 (가상). 실제 비밀 값은 입력받지 않습니다.");
    expect(head).toBe("DB 암호·API 키 같은 비밀 값을 코드 밖에 두고, 권한이 있는 애플리케이션만 읽게 합니다 (가상).");
    expect(rest).toBe("실제 비밀 값은 입력받지 않습니다.");
  });

  it("명사로 끝나는 개조식 문장도 나누고, 마지막에 마침표가 없으면 첫 문장에서도 마침표를 뺀다", () => {
    expect(splitBrief("VPC부터 EC2까지 직접 만들고 인터넷 접속 여부 확인. 단계마다 실제 설정을 검사해 '완료' 표시")).toEqual({
      head: "VPC부터 EC2까지 직접 만들고 인터넷 접속 여부 확인",
      rest: "단계마다 실제 설정을 검사해 '완료' 표시",
    });
    // 영어 낱말·숫자로 끝나는 문장도 마침표 뒤에 공백이 있으면 문장 끝이다
    expect(splitBrief("Resource에는 버킷 ARN이 아니라 객체 ARN(arn:aws:s3:::bucket/*)을 지정. 버킷 ARN만 적으면 GetObject 거부", 0).head).toBe(
      "Resource에는 버킷 ARN이 아니라 객체 ARN(arn:aws:s3:::bucket/*)을 지정",
    );
  });

  it("말줄임표에서는 나누지 않는다", () => {
    expect(splitBrief("화면을 불러오는 중... 잠시 뒤 목록과 상세 정보를 함께 보여 주는 화면", 0).rest).toBeNull();
  });

  it("문장이 하나뿐이거나 나머지가 아주 짧으면 나누지 않는다", () => {
    expect(splitBrief("서버 안의 프로그램이 S3 같은 서비스를 호출할 때 쓸 IAM 역할이며, 액세스 키를 서버에 넣는 대신 연결합니다.").rest).toBeNull();
    expect(splitBrief("학습용으로 단순화한 가상 계산 결과를 보여 주는 화면이며 실제 요청은 보내지 않습니다. (가상)").rest).toBeNull();
  });
});

describe("비용 표: 비용이 없다고 가정한 줄", () => {
  it("계산 항목 없이 '비용 없음' 가정만 있는 줄만 골라낸다", () => {
    const report = estimateCost(createThreeTierSample());
    const free = report.lines.filter(isNoCostLine);
    expect(free.length).toBeGreaterThan(0);
    expect(free.every((l) => l.subtotal === 0 && l.note === NO_COST_NOTE)).toBe(true);
    // 비용이 있는 줄(NAT·ALB·EC2·RDS 등)은 골라내지 않는다
    expect(report.lines.filter((l) => l.subtotal > 0).some(isNoCostLine)).toBe(false);
    expect(free.map((l) => l.resourceType)).toContain("vpc");
    expect(free.map((l) => l.resourceType)).not.toContain("nat-gateway");
  });
});
