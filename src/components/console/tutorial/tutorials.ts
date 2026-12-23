/**
 * 콘솔 튜토리얼 정의.
 * 모든 단계는 사용자가 "다음"을 눌러 넘어간다. 판정(isDone)이 있는 단계는 실제 설정이 맞으면 '완료'로 표시되고 그때 "다음"을 누를 수 있다.
 * 화면 이동도 자동으로 하지 않는다 (안내 패널의 '이 화면으로 이동' 버튼이나 메뉴로 사용자가 직접 이동).
 * 안내는 화면 오른쪽의 패널(tutorial-panel.tsx)에 보이고, 작업할 곳은 화면에서 밝게 표시한다(tutorial-spotlight.tsx).
 */
import { parseIpv4 } from "@/lib/engine/cidr-utils";
import { buildMetricModel } from "@/lib/engine/cloudwatch-engine";
import { DEFAULT_INTERNET_CLIENT_IP, simulateWithTopology } from "@/lib/engine/connectivity-engine";
import { scheduleCanInvoke } from "@/lib/engine/lambda-engine";
import { hasNatSoftware } from "@/lib/engine/nat-instance";
import type { Project, ResourceOfType, S3Bucket } from "@/lib/engine/resource-models";
import { findObject, websiteRequest } from "@/lib/engine/s3-engine";
import { evaluateSecurityGroups } from "@/lib/engine/security-group-engine";
import type { Topology } from "@/lib/engine/topology-engine";
import { TUTORIAL_TOPICS } from "./tutorial-topics";

export interface TutorialContext {
  project: Project;
  topo: Topology;
}

/** 단계에서 할 일 하나 (입력·선택·체크·버튼). 패널에 순서대로 보여 주고, 이름을 누르면 화면의 그 항목을 찾아 준다 */
export interface TutorialTodo {
  /** 양식에 보이는 항목·버튼 이름 */
  label: string;
  /** 넣을 값이나 고를 항목 */
  value?: string;
  /** type: 직접 입력(값 복사 가능, 기본값) · choose: 목록·라디오에서 선택 · check: 체크·스위치 · click: 버튼·탭 누르기 */
  kind?: "type" | "choose" | "check" | "click";
  /** 화면에서 찾을 때 쓰는 이름 (입력란의 레이블이나 aria-label이 label과 다를 때) */
  find?: string;
  /** 짧은 보충 설명 */
  note?: string;
}

export interface TutorialStep {
  id: string;
  title: string;
  /** 설명 문단 */
  body: string[];
  /** 지금 해야 할 일 한 줄 요약 (판정 단계) */
  task?: string;
  /** 할 일을 순서대로 나눈 목록. 있으면 패널에는 task 대신 이 목록을 보여 준다 */
  todo?: TutorialTodo[];
  /** 이 단계의 화면 (해시 경로) */
  path?: string | ((ctx: TutorialContext) => string | null);
  /** 밝게 표시할 요소의 CSS 선택자 (보통 [data-tour="..."]). 쉼표로 여러 곳을 줄 수 있다 */
  target?: string;
  side?: "top" | "right" | "bottom" | "left";
  /** 완료 판정 — 참이면 '완료'로 표시하고 "다음" 버튼을 켠다 (자동으로 넘어가지 않음) */
  isDone?: (ctx: TutorialContext) => boolean;
}

export interface Tutorial {
  id: string;
  title: string;
  description: string;
  minutes: number;
  steps: TutorialStep[];
}

const internetIp = parseIpv4(DEFAULT_INTERNET_CLIENT_IP)!;

function allowsHttpFromInternet(groups: ResourceOfType<"security-group">[]): boolean {
  return evaluateSecurityGroups(groups, "inbound", { protocol: "tcp", port: 80, peerIp: internetIp, peerSecurityGroupIds: [] }).allowed;
}

const publicSubnets = (t: Topology) => t.ofType("subnet").filter((s) => t.classifySubnet(s.id).kind === "public");

function webServers(t: Topology): ResourceOfType<"ec2">[] {
  const pub = new Set(publicSubnets(t).map((s) => s.id));
  return t
    .ofType("ec2")
    .filter((e) => e.config.state === "running" && pub.has(t.subnetOf(e.id) ?? "") && t.enisOf(e.id)[0]?.publicIp !== null && e.config.listenPorts.includes(80))
    .filter((e) => allowsHttpFromInternet(t.securityGroupsOf(e.id)));
}

function firstVpc(t: Topology) {
  return t.ofType("vpc")[0];
}

/** S3 튜토리얼에서 쓰는 버킷: index.html이 있는 버킷, 없으면 가장 최근 버킷 */
function siteBucket(project: Project): S3Bucket | undefined {
  const buckets = project.services.s3.buckets;
  return buckets.find((b) => findObject(b, "index.html")) ?? buckets[buckets.length - 1];
}

/** IAM 튜토리얼에서 쓰는 사용자: 그룹에 속한 사용자, 없으면 가장 최근 사용자 */
function tutorialUser(project: Project) {
  const users = project.services.iam.users;
  return users.find((u) => u.groupIds.length > 0) ?? users[users.length - 1];
}

/** NAT 인스턴스 튜토리얼: 퍼블릭 서브넷이 있는 VPC */
function natLabVpc(t: Topology): string | null {
  const pub = publicSubnets(t)[0];
  return pub ? t.vpcOfSubnet(pub.id) : null;
}

/** 같은 VPC의 퍼블릭이 아닌 서브넷 */
function privateSubnetsOf(t: Topology, vpcId: string | null) {
  return vpcId ? t.subnetsOfVpc(vpcId).filter((s) => t.classifySubnet(s.id).kind !== "public") : [];
}

/** NAT 인스턴스 경로(0.0.0.0/0 → 인스턴스)를 쓰는 프라이빗 서브넷 */
function natInstanceSubnets(t: Topology) {
  return t.ofType("subnet").filter((s) => {
    const cls = t.classifySubnet(s.id);
    return cls.kind === "private-nat" && cls.route?.targetKind === "instance";
  });
}

/** NAT 인스턴스 후보: 퍼블릭 서브넷에 있고 NAT 설정 스크립트가 있는 EC2 */
function natCandidate(t: Topology): ResourceOfType<"ec2"> | undefined {
  const pub = new Set(publicSubnets(t).map((s) => s.id));
  return t.ofType("ec2").find((e) => e.config.state !== "terminated" && pub.has(t.subnetOf(e.id) ?? "") && hasNatSoftware(e.config.userData));
}

/** 프라이빗 서브넷이 쓸 라우팅 테이블: 프라이빗 서브넷에 명시적으로 연결된 테이블, 없으면 IGW 경로가 없는 기본이 아닌 테이블 */
function privateRouteTable(t: Topology): ResourceOfType<"route-table"> | undefined {
  const vpc = natLabVpc(t);
  for (const s of privateSubnetsOf(t, vpc)) {
    const ref = t.routeTableRefFor(s.id);
    if (ref.kind === "explicit") return t.getOfType(ref.routeTableId, "route-table");
  }
  return vpc ? t.routeTablesOfVpc(vpc).find((rt) => !rt.config.main && !t.routesOf(rt.id, vpc).some((r) => r.targetKind === "internet-gateway")) : undefined;
}

/** Lambda 튜토리얼의 함수: Lambda가 맡을 수 있는 실행 역할이 있는 함수 (가장 최근) */
function tutorialFunction(t: Topology): ResourceOfType<"lambda"> | undefined {
  const fns = t.ofType("lambda").filter((f) => t.project.services.iam.roles.some((r) => r.id === f.config.roleId && r.trustedEntity === "lambda.amazonaws.com"));
  return fns[fns.length - 1];
}

/** 그 함수를 호출할 수 있는 활성 일정 */
function tutorialSchedule(t: Topology) {
  const fn = tutorialFunction(t);
  if (!fn) return undefined;
  return t.project.services.eventbridge.schedules.find((s) => s.targetLambdaId === fn.id && s.state === "ENABLED" && scheduleCanInvoke(t.project, s, fn).ok);
}

/** CloudWatch 튜토리얼에서 부하를 받을 대상 (실행 중인 EC2 또는 활성 ALB) */
function loadTarget(t: Topology) {
  return t.ofType("alb").find((a) => a.config.state === "active") ?? t.ofType("ec2").find((e) => e.config.state === "running");
}

export const TUTORIALS: Tutorial[] = [
  {
    ...TUTORIAL_TOPICS["console-tour"],
    steps: [
      {
        id: "welcome",
        title: "AWSP 콘솔 소개",
        body: [
          "AWS 콘솔을 본떠 만든 학습용 가상 콘솔. 실제 AWS 계정·요금 없이 리소스 생성과 설정 연습 가능",
          "중요한 부분을 차례로 밝게 표시. '다음'을 눌러 진행",
        ],
        path: "/",
      },
      {
        id: "side-nav",
        title: "왼쪽 메뉴: 모든 서비스",
        body: ["네트워크(VPC), 서버(EC2), 데이터베이스(RDS), 스토리지(S3), 권한(IAM), 모니터링(CloudWatch) 메뉴 모음", "오른쪽 숫자는 현재 만들어진 리소스 개수"],
        target: '[data-tour="side-nav"]',
        side: "right",
      },
      {
        id: "services",
        title: "서비스 메뉴",
        body: ["서비스별 역할을 짧은 설명과 함께 표시"],
        target: '[data-tour="services-menu"]',
        side: "bottom",
      },
      {
        id: "search",
        title: "검색",
        body: ["화면 이름이나 리소스 ID·이름으로 바로 이동. 키보드 Alt+S로도 열기 가능"],
        target: '[data-tour="search"]',
        side: "bottom",
      },
      {
        id: "home-cards",
        title: "무엇부터 할지 모르겠다면",
        body: ["따라하기: 오른쪽 안내를 따라 한 단계씩 직접 만드는 과정. 실습 문제: 목표만 주어지고 설정이 맞으면 자동으로 완료되는 연습"],
        target: '[data-tour="home-tutorial"]',
        side: "bottom",
        path: "/",
      },
      {
        id: "help",
        title: "도움말",
        body: ["각 화면의 '정보' 링크나 이 버튼을 누르면 오른쪽에 쉬운 설명(비유, 순서, 자주 하는 실수) 표시. 실습 문제도 여기에 있음"],
        target: '[data-tour="help-button"]',
        side: "bottom",
      },
      {
        id: "mode",
        title: "쉬운 모드",
        body: ["같은 샌드박스를 그림으로 보며 끌어다 놓아 설계하는 쉬운 모드로 언제든 전환 가능"],
        target: '[data-tour="mode-switch"]',
        side: "bottom",
      },
      {
        id: "undo",
        title: "실행 취소",
        body: ["잘못 만들거나 지운 리소스는 실행 취소(Ctrl+Z)로 복구. 모든 변경은 이 브라우저에 자동 저장"],
        target: '[data-tour="undo"]',
        side: "bottom",
      },
      {
        id: "end",
        title: "준비 완료",
        body: ["다음 단계: '따라하기: 첫 웹 서버 만들기'로 직접 만들기. 상단 '따라하기' 메뉴에서 언제든 다시 보기 가능"],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["first-web-server"],
    steps: [
      {
        id: "intro",
        title: "만들 구성",
        body: [
          "인터넷에서 접속할 수 있는 웹 서버를 VPC부터 차례로 생성",
          "밝게 표시된 곳을 따라 설정. 다른 화면은 '이 화면으로 이동'이나 밝게 표시된 메뉴로 이동, 완료되면 '다음' 클릭",
        ],
      },
      {
        id: "vpc",
        title: "① VPC 만들기",
        body: ["VPC는 내 리소스만 들어가는 가상 네트워크. 만들 때 주소 범위(CIDR) 지정"],
        task: "이름 태그 my-vpc, IPv4 CIDR 10.0.0.0/16을 입력하고 VPC 생성.",
        todo: [
          { label: "이름 태그", value: "my-vpc" },
          { label: "IPv4 CIDR", value: "10.0.0.0/16" },
          { label: "VPC 생성", kind: "click" },
        ],
        path: "/vpc/vpcs/create",
        target: '[data-tour="vpc-fields"], [data-tour="vpc-form"] [data-tour="form-actions"]',
        side: "left",
        isDone: ({ topo }) => topo.ofType("vpc").length > 0,
      },
      {
        id: "subnet",
        title: "② 서브넷 만들기",
        body: ["서브넷은 VPC를 나눈 구역이고 서버가 놓이는 곳. 서브넷 CIDR은 VPC 범위 안이어야 함"],
        task: "VPC를 고르고 이름 public-a, 가용 영역 ap-northeast-2a, CIDR 10.0.1.0/24를 입력한 뒤 서브넷 생성.",
        todo: [
          { label: "VPC ID", value: "my-vpc", kind: "choose" },
          { label: "서브넷 이름", value: "public-a" },
          { label: "가용 영역", value: "ap-northeast-2a", kind: "choose" },
          { label: "IPv4 서브넷 CIDR 블록", value: "10.0.1.0/24" },
          { label: "서브넷 생성", kind: "click" },
        ],
        path: "/vpc/subnets/create",
        target: '[data-tour="subnet-form"]',
        side: "left",
        isDone: ({ topo }) => topo.ofType("subnet").some((s) => !!topo.vpcOfSubnet(s.id)),
      },
      {
        id: "igw",
        title: "③-1 인터넷 게이트웨이 만들기",
        body: ["인터넷 게이트웨이는 VPC와 인터넷을 잇는 정문. 만든 직후에는 어느 VPC에도 연결되지 않은 상태"],
        task: "'인터넷 게이트웨이 생성' 클릭. 이름은 비워도 됨",
        todo: [
          { label: "인터넷 게이트웨이 생성", kind: "click", note: "이름은 비워도 됨" },
        ],
        path: "/vpc/igws/create",
        target: '[data-tour="igw-form"]',
        side: "left",
        isDone: ({ topo }) => topo.ofType("internet-gateway").length > 0,
      },
      {
        id: "igw-attach",
        title: "③-2 VPC에 연결",
        body: ["만든 정문을 건물(VPC)에 다는 단계. VPC 하나에는 인터넷 게이트웨이 하나만 연결 가능"],
        task: "사용 가능한 VPC에서 방금 만든 VPC 선택 → '연결' 클릭",
        todo: [
          { label: "사용 가능한 VPC", value: "my-vpc", kind: "choose" },
          { label: "인터넷 게이트웨이 연결", kind: "click" },
        ],
        path: ({ topo }) => {
          const igw = topo.ofType("internet-gateway").find((g) => !topo.vpcOfIgw(g.id));
          return igw ? `/vpc/igws/${igw.id}/attach` : null;
        },
        target: '[data-tour="igw-attach"]',
        side: "left",
        isDone: ({ topo }) => topo.ofType("vpc").some((v) => !!topo.igwOfVpc(v.id)),
      },
      {
        id: "route",
        title: "④ 라우팅: 인터넷으로 가는 길 만들기",
        body: [
          "서브넷이 '퍼블릭'이 되려면 라우팅 테이블에 '0.0.0.0/0(그 밖의 모든 곳) → 인터넷 게이트웨이' 경로 필요",
          "지금 서브넷은 VPC의 기본(main) 라우팅 테이블을 쓰므로 그 표에 경로 추가",
        ],
        task: "'라우팅 추가'에서 0.0.0.0/0 → 인터넷 게이트웨이 설정 후 저장",
        todo: [
          { label: "라우팅 추가", kind: "click" },
          { label: "대상 (Destination)", value: "0.0.0.0/0", find: "경로 1 대상 CIDR" },
          { label: "대상 (Target)", value: "인터넷 게이트웨이", kind: "choose", find: "경로 1 대상 리소스" },
          { label: "변경 사항 저장", kind: "click" },
        ],
        path: ({ topo }) => {
          const vpc = topo.ofType("vpc").find((v) => !!topo.igwOfVpc(v.id)) ?? firstVpc(topo);
          const rt = vpc ? topo.mainRouteTableOf(vpc.id) : undefined;
          return rt ? `/vpc/route-tables/${rt.id}/edit-routes` : null;
        },
        target: '[data-tour="routes-form"]',
        side: "left",
        isDone: ({ topo }) => publicSubnets(topo).length > 0,
      },
      {
        id: "sg",
        title: "⑤ 보안 그룹: 웹 요청 허용",
        body: ["보안 그룹은 서버의 출입 명단이고, 명단에 없는 트래픽은 모두 거부. 웹 서버는 HTTP(80) 요청 허용 필요"],
        task: "이름 web-sg와 VPC 지정 → 인바운드에 HTTP(80) · Anywhere-IPv4 추가 → 생성",
        todo: [
          { label: "보안 그룹 이름", value: "web-sg" },
          { label: "설명", value: "web server", note: "AWS에서 필수" },
          { label: "VPC", value: "my-vpc", kind: "choose" },
          { label: "규칙 추가", kind: "click", note: "인바운드 규칙" },
          { label: "유형", value: "HTTP", kind: "choose", find: "규칙 1 유형" },
          { label: "소스", value: "Anywhere-IPv4", kind: "choose", find: "규칙 1 소스 유형" },
          { label: "보안 그룹 생성", kind: "click" },
        ],
        path: "/vpc/security-groups/create",
        target: '[data-tour="sg-form"]',
        side: "left",
        isDone: ({ topo }) => topo.ofType("security-group").some((g) => !g.config.isDefault && allowsHttpFromInternet([g])),
      },
      {
        id: "ec2",
        title: "⑥ 웹 서버(EC2) 시작",
        body: ["서버를 퍼블릭 서브넷에 배치하는 단계. 인터넷에서 접속하려면 퍼블릭 IP와 웹 서버 프로그램(사용자 데이터) 필요", "시작하면 Pending을 거쳐 몇 초 뒤 Running 상태"],
        task: "서브넷 public-a, 퍼블릭 IP 활성화, 보안 그룹 web-sg 선택 → 사용자 데이터 '웹 서버 설치' 선택 → 시작",
        todo: [
          { label: "이름", value: "web-1" },
          { label: "서브넷", value: "public-a", kind: "choose" },
          { label: "퍼블릭 IP 자동 할당", value: "활성화", kind: "choose" },
          { label: "방화벽(보안 그룹)", value: "기존 보안 그룹 선택 → web-sg", kind: "choose" },
          { label: "사용자 데이터 템플릿", value: "웹 서버 설치", kind: "choose" },
          { label: "인스턴스 시작", kind: "click" },
        ],
        path: "/ec2/instances/launch",
        target: '[data-tour="launch-form"]',
        side: "left",
        isDone: ({ topo }) => webServers(topo).length > 0,
      },
      {
        id: "analyze",
        title: "⑦ 인터넷 접속 분석",
        body: ["Reachability Analyzer: 가상 패킷이 라우팅·네트워크 ACL·보안 그룹을 통과하는지 단계별로 표시"],
        task: "인터넷 → 웹 서버 TCP 80 경로 생성 후 분석",
        todo: [
          { label: "소스 유형", value: "인터넷", kind: "choose" },
          { label: "대상 유형", value: "인스턴스", kind: "choose" },
          { label: "대상", value: "web-1", kind: "choose" },
          { label: "대상 포트", value: "80" },
          { label: "경로 생성 및 분석", kind: "click" },
        ],
        path: "/vpc/reachability/create",
        target: '[data-tour="path-form"]',
        side: "left",
        isDone: ({ project, topo }) =>
          project.networkPaths.some(
            (p) =>
              p.lastAnalysis?.outcome === "success" &&
              p.request.source.kind === "internet" &&
              p.request.destination.kind === "resource" &&
              topo.get(p.request.destination.resourceId)?.type === "ec2" &&
              simulateWithTopology(topo, p.request).outcome === "success",
          ),
      },
      {
        id: "done",
        title: "웹 서버 완성",
        body: [
          "인터넷 → 인터넷 게이트웨이 → 퍼블릭 서브넷 → 보안 그룹 → 웹 서버까지 통신 경로 직접 구성 완료",
          "다음 도전: 보안 그룹의 HTTP 규칙 삭제 후 다시 분석(막히는 위치 확인), 실습 문제 'ALB와 EC2 구성', CloudWatch 가상 부하와 경보",
        ],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["iam-access-key"],
    steps: [
      {
        id: "intro",
        title: "IAM: 누가 무엇을 할 수 있는지",
        body: [
          "IAM은 AWS의 출입 관리 부서. 사람이나 프로그램마다 사용자를 만들고 필요한 권한(정책)만 부여",
          "순서: ① 그룹 만들기(권한 묶음) → ② 사용자 만들기 → ③ 가상 액세스 키 발급 → ④ 정책 시뮬레이터로 확인",
          "여기서 만드는 키는 PGSIM으로 시작하는 연습용 가상 값. 실제 AWS 키·비밀번호 입력 금지",
        ],
      },
      {
        id: "group",
        title: "① 사용자 그룹 만들기",
        body: ["권한은 사람마다 따로 주기보다 그룹에 붙여 두는 편이 관리가 쉬움. 그룹에 들어간 사용자는 그룹 권한을 물려받음"],
        task: "그룹 이름 developers 입력 → 권한 정책 AmazonS3ReadOnlyAccess 체크 → '그룹 생성' 클릭",
        todo: [
          { label: "사용자 그룹 이름", value: "developers" },
          { label: "AmazonS3ReadOnlyAccess", kind: "check", note: "권한 정책 목록에서 체크" },
          { label: "그룹 생성", kind: "click" },
        ],
        path: "/iam/groups/create",
        target: '[data-tour="iam-group-form"]',
        side: "left",
        isDone: ({ project }) => project.services.iam.groups.some((g) => g.policyIds.length > 0),
      },
      {
        id: "user",
        title: "② 사용자 만들기",
        body: ["사용자는 사람 한 명이나 프로그램 하나. 권한 설정 단계에서 방금 만든 그룹에 추가"],
        task: "사용자 이름 dev-kim → '다음' → '그룹에 사용자 추가'에서 developers 선택 → '다음' → '사용자 생성' 클릭",
        todo: [
          { label: "사용자 이름", value: "dev-kim" },
          { label: "다음", kind: "click" },
          { label: "그룹에 사용자 추가", kind: "choose", note: "권한 옵션" },
          { label: "developers", kind: "check", note: "사용자 그룹 목록에서 체크" },
          { label: "다음", kind: "click" },
          { label: "사용자 생성", kind: "click" },
        ],
        path: "/iam/users/create",
        target: '[data-tour="iam-user-form"]',
        side: "left",
        isDone: ({ project }) => project.services.iam.users.some((u) => u.groupIds.length > 0),
      },
      {
        id: "key",
        title: "③ 가상 액세스 키 발급",
        body: [
          "액세스 키는 프로그램(CLI·SDK)이 이 사용자로 AWS를 호출할 때 쓰는 ID + 비밀 키. 비밀 키는 만들 때 한 번만 표시",
          "AWS는 키를 만들기 전에 더 안전한 대안(역할, 임시 자격 증명)을 먼저 권장. 용도를 바꿔 가며 안내 문구 비교",
        ],
        task: "사용 사례 '명령줄 인터페이스(CLI)' → 확인 체크 → '다음' → '액세스 키 만들기' → 비밀 키 '표시'로 확인 → '완료' 클릭",
        todo: [
          { label: "명령줄 인터페이스(CLI)", kind: "choose", note: "사용 사례" },
          { label: "권장 사항 확인", kind: "check", note: "안내 문구 아래의 확인 칸" },
          { label: "다음", kind: "click" },
          { label: "액세스 키 만들기", kind: "click" },
          { label: "표시", kind: "click", note: "비밀 키는 지금만 표시" },
          { label: "완료", kind: "click" },
        ],
        path: ({ project }) => {
          const user = tutorialUser(project);
          return user ? `/iam/users/${user.id}/create-access-key` : "/iam/users";
        },
        target: '[data-tour="iam-key-form"]',
        side: "left",
        isDone: ({ project }) => project.services.iam.users.some((u) => u.accessKeys.length > 0),
      },
      {
        id: "simulator",
        title: "④ 정책 시뮬레이터로 확인",
        body: [
          "그룹 정책이 읽기만 허용하므로 dev-kim으로 S3 GetObject를 시뮬레이션하면 '허용됨', PutObject는 '거부됨(암묵적)'",
          "'이 서비스의 모든 작업 평가'로 한 번에 비교 가능",
        ],
        path: "/iam/simulator",
        target: '[data-tour="iam-simulator"]',
        side: "left",
      },
      {
        id: "done",
        title: "IAM 기본 흐름 완료",
        body: [
          "그룹 → 사용자 → 액세스 키 → 권한 확인 순서 직접 실습 완료",
          "다음 도전: 역할 메뉴에서 'AWS 서비스 - EC2' 역할을 만들어 인스턴스에 연결 → S3 접근 테스트에서 'EC2 인스턴스'로 시험. 서버에 키를 넣지 않아도 접근되는 것 확인 가능",
        ],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["s3-static-site"],
    steps: [
      {
        id: "intro",
        title: "S3: 파일을 담는 버킷",
        body: [
          "S3는 파일(객체)을 버킷에 저장하는 서비스. HTML 파일을 올리면 간단한 웹 사이트로도 사용 가능",
          "순서: ① 버킷 만들기 → ② index.html 올리기 → ③ 웹 사이트 호스팅 켜기 → ④ 퍼블릭 액세스 차단 끄기 → ⑤ 버킷 정책으로 공개 → ⑥ 열어 보기",
          "핵심: 기본값은 '비공개'이고, 공개하려면 두 단계(차단 해제 + 정책) 모두 필요",
        ],
      },
      {
        id: "bucket",
        title: "① 버킷 만들기",
        body: ["버킷 이름은 전 세계 모든 AWS 계정에서 하나뿐이어야 함. test 같은 흔한 이름은 이미 사용 중이라는 오류 표시"],
        task: "버킷 이름 my-site-날짜-이니셜(예: my-site-1023-kim) 입력, 나머지는 그대로 두고 '버킷 만들기' 클릭",
        todo: [
          { label: "버킷 이름", value: "my-site-1023-kim", note: "전 세계에서 하나뿐이어야 하므로 날짜·이니셜은 바꿔 입력" },
          { label: "버킷 만들기", kind: "click" },
        ],
        path: "/s3/create",
        target: '[data-tour="s3-create-form"]',
        side: "left",
        isDone: ({ project }) => project.services.s3.buckets.length > 0,
      },
      {
        id: "upload",
        title: "② index.html 올리기",
        body: ["'텍스트 파일 직접 만들기'에 예시 HTML 포함. 그대로 쓰거나 내용 수정 가능"],
        task: "파일 이름 index.html 확인 → '목록에 추가' → '업로드' 클릭",
        todo: [
          { label: "파일 이름(키)", value: "index.html" },
          { label: "목록에 추가", kind: "click" },
          { label: "업로드", kind: "click" },
        ],
        path: ({ project }) => {
          const b = siteBucket(project);
          return b ? `/s3/buckets/${b.id}/upload` : null;
        },
        target: '[data-tour="s3-upload-form"]',
        side: "left",
        isDone: ({ project }) => project.services.s3.buckets.some((b) => !!findObject(b, "index.html")),
      },
      {
        id: "website",
        title: "③ 정적 웹 사이트 호스팅 켜기",
        body: ["호스팅을 켜면 버킷에 웹 사이트 주소(엔드포인트) 생성. 주소가 /로 끝나면 인덱스 문서(index.html) 표시"],
        task: "'정적 웹 사이트 호스팅 활성화' 켜기 → 인덱스 문서 index.html 확인 → '변경 사항 저장' 클릭",
        todo: [
          { label: "정적 웹 사이트 호스팅 활성화", kind: "check", note: "스위치 켜기" },
          { label: "인덱스 문서", value: "index.html" },
          { label: "변경 사항 저장", kind: "click" },
        ],
        path: ({ project }) => {
          const b = siteBucket(project);
          return b ? `/s3/buckets/${b.id}/edit-website` : null;
        },
        target: '[data-tour="s3-website-form"]',
        side: "left",
        isDone: ({ project }) => !!siteBucket(project)?.website.enabled,
      },
      {
        id: "bpa",
        title: "④ 퍼블릭 액세스 차단 끄기",
        body: [
          "웹 사이트 방문자는 로그인하지 않은 익명 사용자. 퍼블릭 액세스 차단이 켜져 있으면 공개 정책의 저장·적용 모두 불가",
          "실제 AWS에서 데이터 유출 사고가 자주 나는 설정이므로 꼭 공개해야 하는 버킷에서만 해제",
        ],
        task: "'모든 퍼블릭 액세스 차단' 체크 해제 → 확인 칸에 '확인' 입력 → '변경 사항 저장' 클릭",
        todo: [
          { label: "모든 퍼블릭 액세스 차단", kind: "check", note: "체크 해제" },
          { label: "설정 변경 확인", value: "확인", find: "확인하려면 필드에" },
          { label: "변경 사항 저장", kind: "click" },
        ],
        path: ({ project }) => {
          const b = siteBucket(project);
          return b ? `/s3/buckets/${b.id}/edit-bpa` : null;
        },
        target: '[data-tour="s3-bpa-form"]',
        side: "left",
        isDone: ({ project }) => {
          const b = siteBucket(project);
          return !!b && !b.blockPublicAccess.blockPublicPolicy && !b.blockPublicAccess.restrictPublicBuckets;
        },
      },
      {
        id: "policy",
        title: "⑤ 버킷 정책으로 공개",
        body: ["버킷 정책에 'Principal \"*\"(누구나)에게 s3:GetObject(읽기) 허용'을 적으면 인터넷에서 객체 읽기 가능"],
        task: "'퍼블릭 읽기 (정적 웹 사이트용)' 예시 클릭 → 내용 확인 → '변경 사항 저장' 클릭",
        todo: [
          { label: "퍼블릭 읽기 (정적 웹 사이트용)", kind: "click", note: "예시 버튼" },
          { label: "변경 사항 저장", kind: "click" },
        ],
        path: ({ project }) => {
          const b = siteBucket(project);
          return b ? `/s3/buckets/${b.id}/edit-policy` : null;
        },
        target: '[data-tour="s3-policy-form"]',
        side: "left",
        isDone: ({ project }) => {
          const b = siteBucket(project);
          return !!b && websiteRequest(project, b.id, "/").status === 200;
        },
      },
      {
        id: "preview",
        title: "⑥ 웹 사이트 열어 보기",
        body: ["가상 브라우저로 웹 사이트 주소에 요청. 200 OK와 함께 올린 HTML이 보이면 성공. 없는 경로(/abc) 요청 결과도 비교"],
        path: ({ project }) => {
          const b = siteBucket(project);
          return b ? `/s3/buckets/${b.id}?tab=properties` : null;
        },
        target: '[data-tour="s3-website-preview"]',
        side: "bottom",
      },
      {
        id: "done",
        title: "웹 사이트 공개 완료",
        body: [
          "비공개가 기본인 S3를 '차단 해제 + 버킷 정책' 두 단계로 공개 완료",
          "다음 도전: S3 접근 테스트에서 익명 사용자로 PutObject 시험(거부 확인), 퍼블릭 액세스 차단을 다시 켜서 웹 사이트 403 확인",
        ],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["cloudwatch-alarm"],
    steps: [
      {
        id: "intro",
        title: "CloudWatch: 계기판과 경고등",
        body: [
          "CloudWatch는 서버 CPU·요청 수 같은 숫자(지표)를 모아 그래프로 보여 주고 기준을 넘으면 경보를 울리는 서비스",
          "순서: ① 부하를 받을 서버 준비 → ② 가상 부하 주기 → ③ 그래프 보기 → ④ 경보 만들기 → ⑤ 경보 상태 확인",
          "이 시뮬레이터의 지표는 실제 수집값이 아닌, 설정과 가상 부하로 계산한 값",
        ],
      },
      {
        id: "server",
        title: "① 부하를 받을 서버 준비",
        body: ["실행 중인 EC2 인스턴스나 로드 밸런서 필요. 없으면 '첫 웹 서버 만들기' 따라하기나 첫 화면의 '예시 구경하기'로 준비"],
        task: "실행 중인(Running) 인스턴스가 하나 이상 있으면 자동 완료",
        path: "/ec2/instances",
        isDone: ({ topo }) => !!loadTarget(topo),
      },
      {
        id: "load",
        title: "② 가상 부하 주기",
        body: ["'분당 N번 요청이 온다'는 가정. 보안 그룹·라우팅을 통과한 요청만 서버에 도착해 CPU 상승"],
        task: "대상과 포트(보통 80) 확인 → 분당 요청 '많음', 시작 시점 '15분 전부터 진행 중' 선택 → '부하 시작' 클릭",
        todo: [
          { label: "대상", value: "웹 서버나 로드 밸런서", kind: "choose" },
          { label: "포트", value: "80" },
          { label: "분당 요청 수", value: "많음", kind: "choose" },
          { label: "시작 시점", value: "15분 전부터 진행 중", kind: "choose" },
          { label: "부하 시작", kind: "click" },
        ],
        path: "/cloudwatch/load",
        target: "#tour-cw-load-form",
        side: "bottom",
        isDone: ({ project, topo }) => buildMetricModel(project, topo).loads.some((l) => l.reaches),
      },
      {
        id: "metrics",
        title: "③ CPU 그래프 보기",
        body: ["지표 화면에서 서버의 CPUUtilization을 고르면 부하 시작 시점부터 오른 CPU 확인 가능. 그래프에 마우스를 올리면 시각별 값 표시"],
        path: ({ topo }) => {
          const ec2 = topo.ofType("ec2").find((e) => e.config.state === "running");
          return ec2 ? `/cloudwatch/metrics?ns=AWS/EC2&resource=${ec2.id}&metric=CPUUtilization` : "/cloudwatch/metrics";
        },
      },
      {
        id: "alarm",
        title: "④ 경보 만들기",
        body: ["경보 조건 예: '최근 N개 기간 중 M개가 기준을 넘으면 ALARM'. 미리 보기 그래프의 빨간 선이 임계값"],
        task: "지표 CPUUtilization, 조건 '보다 큼', 임계값 70 → '다음' → 알림 켜기 → '다음' → 이름 high-cpu → '다음' → '경보 생성' 클릭",
        todo: [
          { label: "지표 이름", value: "CPUUtilization", kind: "choose" },
          { label: "임계값", value: "70", note: "조건은 '보다 큼'" },
          { label: "다음", kind: "click" },
          { label: "다음", kind: "click", note: "알림은 켠 채로" },
          { label: "경보 이름", value: "high-cpu" },
          { label: "다음", kind: "click" },
          { label: "경보 생성", kind: "click" },
        ],
        path: ({ topo }) => {
          const ec2 = topo.ofType("ec2").find((e) => e.config.state === "running");
          return ec2 ? `/cloudwatch/alarms/create?ns=AWS/EC2&resource=${ec2.id}&metric=CPUUtilization` : "/cloudwatch/alarms/create";
        },
        target: '[data-tour="cw-alarm-form"]',
        side: "left",
        isDone: ({ project }) => project.services.cloudwatch.alarms.length > 0,
      },
      {
        id: "watch",
        title: "⑤ 경보 상태 확인",
        body: [
          "경보 상세 화면에서 현재 상태·이유·상태 변화 기록 확인. 부하가 진행 중이면 1분 안에 ALARM이 되고 화면 위쪽에 알림 표시",
          "부하가 끝나면 다시 OK. 가상 부하 화면의 '중지'로 확인 가능",
        ],
        path: ({ project }) => {
          const alarm = project.services.cloudwatch.alarms[project.services.cloudwatch.alarms.length - 1];
          return alarm ? `/cloudwatch/alarms/${alarm.id}` : "/cloudwatch/alarms";
        },
      },
      {
        id: "done",
        title: "모니터링 기본 완료",
        body: [
          "지표 → 그래프 → 경보 → 알림 흐름 직접 실습 완료",
          "다음 도전: 인스턴스 유형 키우기(t3.micro → t3.medium)나 로드 밸런서 뒤 서버 추가 후 같은 부하에서 CPU 감소 폭 비교. 대시보드에 그래프 모아 두기도 가능",
        ],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["nat-instance"],
    steps: [
      {
        id: "intro",
        title: "NAT 인스턴스란?",
        body: [
          "프라이빗 서브넷의 서버도 업데이트·외부 API 호출을 위해 인터넷으로 나가야 할 때가 있음. 이때 출발지 주소를 바꿔 대신 내보내는 장치가 NAT",
          "NAT 게이트웨이: AWS가 관리해 편하지만 시간당 요금과 처리 데이터(GB)당 요금 발생. NAT 인스턴스: 퍼블릭 서브넷의 EC2가 같은 일을 해 인스턴스 요금만 들지만 장애 대비·패치는 직접 처리. AWS는 운영 환경에 NAT 게이트웨이 권장",
          "순서: ① 프라이빗 서브넷과 라우팅 테이블 → ② NAT용 보안 그룹 → ③ NAT 인스턴스 시작(NAT 설정 스크립트) → ④ 소스/대상 확인 중지 → ⑤ 경로 추가 → ⑥ 프라이빗 서버 → ⑦ 통신 분석 → ⑧ 비용 비교",
          "이 시뮬레이터는 운영체제나 iptables를 실제로 실행하지 않음. 사용자 데이터 스크립트의 NAT 설정 유무, 소스/대상 확인, 경로로 동작 계산",
        ],
      },
      {
        id: "public",
        title: "준비: 퍼블릭 서브넷",
        body: ["NAT 인스턴스 자신도 인터넷 게이트웨이 경로(0.0.0.0/0 → IGW)로 인터넷에 나가므로 그 경로가 있는 퍼블릭 서브넷에 배치"],
        task: "퍼블릭 서브넷이 없으면 '첫 웹 서버 만들기' 따라하기의 ①~④부터 진행. 이미 있으면 '다음' 클릭",
        path: "/vpc/subnets",
        isDone: ({ topo }) => publicSubnets(topo).length > 0,
      },
      {
        id: "private-subnet",
        title: "①-1 프라이빗 서브넷 만들기",
        body: ["외부에 드러나지 않을 서버를 둘 구역. 퍼블릭 서브넷과 같은 VPC에 생성"],
        task: "퍼블릭 서브넷이 있는 VPC 선택 → 이름 private-a, CIDR 10.0.11.0/24(VPC 범위 안의 겹치지 않는 범위) → '서브넷 생성' 클릭",
        todo: [
          { label: "VPC ID", value: "퍼블릭 서브넷이 있는 VPC", kind: "choose" },
          { label: "서브넷 이름", value: "private-a" },
          { label: "IPv4 서브넷 CIDR 블록", value: "10.0.11.0/24", note: "VPC 범위 안의 겹치지 않는 범위" },
          { label: "서브넷 생성", kind: "click" },
        ],
        path: "/vpc/subnets/create",
        target: '[data-tour="subnet-form"]',
        side: "left",
        isDone: ({ topo }) => {
          const vpc = natLabVpc(topo);
          return !!vpc && topo.subnetsOfVpc(vpc).length >= 2;
        },
      },
      {
        id: "private-rt",
        title: "①-2 프라이빗 라우팅 테이블 연결",
        body: [
          "새 서브넷은 VPC의 기본(main) 라우팅 테이블 사용. 기본 테이블에 IGW 경로가 있으면 새 서브넷도 퍼블릭으로 바뀜",
          "IGW 경로가 없는 라우팅 테이블(private-rt)을 따로 만들어 프라이빗 서브넷에 연결. 이미 프라이빗(IGW 경로 없음)으로 판정되면 이 단계는 자동 완료",
        ],
        task: "'라우팅 테이블 생성'에서 이름 private-rt, VPC 선택 후 생성 → '서브넷 연결 편집'에서 private-a 체크 → 저장",
        todo: [
          { label: "이름", value: "private-rt", note: "라우팅 테이블 생성 화면" },
          { label: "VPC", value: "같은 VPC", kind: "choose" },
          { label: "라우팅 테이블 생성", kind: "click" },
          { label: "private-a", kind: "check", note: "'이 화면으로 이동'을 다시 눌러 서브넷 연결 편집에서 체크", find: "private-a 선택" },
          { label: "연결 저장", kind: "click" },
        ],
        path: ({ topo }) => {
          const rt = privateRouteTable(topo);
          return rt ? `/vpc/route-tables/${rt.id}/edit-associations` : "/vpc/route-tables/create";
        },
        target: '[data-tour="rt-associations"], [data-tour="rt-form"]',
        side: "left",
        isDone: ({ topo }) => privateSubnetsOf(topo, natLabVpc(topo)).length > 0,
      },
      {
        id: "nat-sg",
        title: "② NAT 인스턴스용 보안 그룹",
        body: [
          "NAT 인스턴스는 프라이빗 서브넷에서 오는 요청을 받아야 함. AWS 문서 권장: 프라이빗 서브넷 CIDR에서 오는 HTTP(80)·HTTPS(443) 인바운드 허용",
          "아웃바운드는 기본값(모든 트래픽 허용)이어도 동작. AWS 문서 권장은 인터넷으로 나가는 HTTP·HTTPS만 허용",
        ],
        task: "이름 nat-sg, 설명 'NAT instance', 같은 VPC 선택 → 인바운드 규칙 HTTP·HTTPS 추가, 소스 '사용자 지정' 10.0.11.0/24(프라이빗 서브넷 CIDR) → '보안 그룹 생성' 클릭",
        todo: [
          { label: "보안 그룹 이름", value: "nat-sg" },
          { label: "설명", value: "NAT instance" },
          { label: "VPC", value: "같은 VPC", kind: "choose" },
          { label: "규칙 추가", kind: "click", note: "인바운드에 두 번" },
          { label: "규칙 1 유형", value: "HTTP", kind: "choose" },
          { label: "규칙 1 소스", value: "10.0.11.0/24", note: "소스 유형은 '사용자 지정'", find: "규칙 1 소스 CIDR" },
          { label: "규칙 2 유형", value: "HTTPS", kind: "choose" },
          { label: "규칙 2 소스", value: "10.0.11.0/24", find: "규칙 2 소스 CIDR" },
          { label: "보안 그룹 생성", kind: "click" },
        ],
        path: "/vpc/security-groups/create",
        target: '[data-tour="sg-form"]',
        side: "left",
        isDone: ({ topo }) => {
          const vpc = natLabVpc(topo);
          const samples = privateSubnetsOf(topo, vpc)
            .map((s) => parseIpv4(topo.suggestPrivateIp(s.id) ?? ""))
            .filter((ip): ip is number => ip !== null);
          return topo
            .ofType("security-group")
            .some(
              (g) =>
                !g.config.isDefault &&
                topo.vpcOf(g.id) === vpc &&
                samples.some((ip) => evaluateSecurityGroups([g], "inbound", { protocol: "tcp", port: 443, peerIp: ip, peerSecurityGroupIds: [] }).allowed),
            );
        },
      },
      {
        id: "nat-launch",
        title: "③ NAT 인스턴스 시작",
        body: [
          "NAT 인스턴스는 평범한 EC2. 운영체제 안에서 IP 포워딩을 켜고 iptables MASQUERADE로 출발지 주소를 바꾸면 NAT로 동작",
          "AWS 문서 절차: 이 설정(iptables-services 설치, net.ipv4.ip_forward=1, MASQUERADE 규칙 저장)을 넣은 NAT AMI를 만들어 시작. 이 시뮬레이터에는 AMI 만들기가 없어 사용자 데이터 템플릿 'NAT 인스턴스'로 같은 명령 입력. 실습에는 가장 작은 유형(t3.micro)으로 충분",
        ],
        task: "이름 nat-instance, Amazon Linux 2023, t3.micro, 퍼블릭 서브넷, 퍼블릭 IP 자동 할당 '활성화', 보안 그룹 nat-sg, 고급 세부 정보의 사용자 데이터 'NAT 인스턴스' 선택 → '인스턴스 시작' 클릭",
        todo: [
          { label: "이름", value: "nat-instance" },
          { label: "서브넷", value: "public-a (퍼블릭 서브넷)", kind: "choose" },
          { label: "퍼블릭 IP 자동 할당", value: "활성화", kind: "choose" },
          { label: "방화벽(보안 그룹)", value: "기존 보안 그룹 선택 → nat-sg", kind: "choose" },
          { label: "사용자 데이터 템플릿", value: "NAT 인스턴스", kind: "choose" },
          { label: "인스턴스 시작", kind: "click" },
        ],
        path: "/ec2/instances/launch",
        target: '[data-tour="launch-form"]',
        side: "left",
        isDone: ({ topo }) => !!natCandidate(topo),
      },
      {
        id: "src-dst",
        title: "④ 소스/대상 확인 중지",
        body: [
          "EC2는 기본으로 자기 주소가 출발지나 목적지가 아닌 트래픽을 버림(소스/대상 확인). NAT 인스턴스는 남의 트래픽을 전달하므로 이 기능 중지 필요",
          "이 설정은 인스턴스 시작 후 변경",
        ],
        task: "NAT 인스턴스 화면에서 작업 → 네트워킹 → '소스/대상 확인 변경' → '중지' 체크 → 저장",
        todo: [
          { label: "작업", kind: "click" },
          { label: "소스/대상 확인 변경", kind: "click", note: "네트워킹 묶음" },
          { label: "소스/대상 확인 중지", kind: "check" },
          { label: "저장", kind: "click" },
        ],
        path: ({ topo }) => {
          const nat = natCandidate(topo);
          return nat ? `/ec2/instances/${nat.id}` : "/ec2/instances";
        },
        target: '[data-tour="instance-actions"]',
        side: "bottom",
        isDone: ({ topo }) => natCandidate(topo)?.config.sourceDestCheck === false,
      },
      {
        id: "route",
        title: "⑤ 프라이빗 경로: 0.0.0.0/0 → NAT 인스턴스",
        body: ["프라이빗 서브넷에서 인터넷으로 가는 트래픽을 NAT 인스턴스로 보내는 경로. 경로 대상(Target)으로 '인스턴스' 선택 가능"],
        task: "'라우팅 추가' → 대상(Destination) 0.0.0.0/0, 대상(Target) 인스턴스 · nat-instance 선택 → '변경 사항 저장' 클릭",
        todo: [
          { label: "라우팅 추가", kind: "click" },
          { label: "대상 (Destination)", value: "0.0.0.0/0", find: "경로 1 대상 CIDR" },
          { label: "대상 (Target)", value: "인스턴스 · nat-instance", kind: "choose", find: "경로 1 대상 리소스" },
          { label: "변경 사항 저장", kind: "click" },
        ],
        path: ({ topo }) => {
          const rt = privateRouteTable(topo);
          return rt ? `/vpc/route-tables/${rt.id}/edit-routes` : "/vpc/route-tables";
        },
        target: '[data-tour="routes-form"]',
        side: "left",
        isDone: ({ topo }) => natInstanceSubnets(topo).length > 0,
      },
      {
        id: "worker",
        title: "⑥ 프라이빗 서버 시작",
        body: ["프라이빗 서브넷에 퍼블릭 IP가 없는 서버를 두는 단계. 인터넷에서 직접 접속은 불가, NAT 인스턴스를 거쳐 밖으로 나가는 것은 가능"],
        task: "이름 worker-1, 서브넷 private-a, 퍼블릭 IP 자동 할당 '비활성화' → '인스턴스 시작' 클릭 (보안 그룹은 기본값이어도 됨)",
        todo: [
          { label: "이름", value: "worker-1" },
          { label: "서브넷", value: "private-a", kind: "choose" },
          { label: "퍼블릭 IP 자동 할당", value: "비활성화", kind: "choose" },
          { label: "인스턴스 시작", kind: "click", note: "보안 그룹은 기본값이어도 됨" },
        ],
        path: "/ec2/instances/launch",
        target: '[data-tour="launch-form"]',
        side: "left",
        isDone: ({ topo }) => {
          const subnets = new Set(natInstanceSubnets(topo).map((s) => s.id));
          return topo.ofType("ec2").some((e) => e.config.state !== "terminated" && subnets.has(topo.subnetOf(e.id) ?? ""));
        },
      },
      {
        id: "analyze",
        title: "⑦ 프라이빗 서버 → 인터넷 분석",
        body: ["Reachability Analyzer로 프라이빗 서버의 요청이 NAT 인스턴스와 인터넷 게이트웨이를 거쳐 나가는지 확인. 단계마다 소스/대상 확인, MASQUERADE 주소 변환, 보안 그룹 판정 표시"],
        task: "소스 유형 '인스턴스' worker-1, 대상 유형 '인터넷', 프로토콜 TCP, 포트 443 → '경로 생성 및 분석' 클릭 (worker-1이 Running이 된 뒤 분석)",
        todo: [
          { label: "소스 유형", value: "인스턴스", kind: "choose" },
          { label: "소스", value: "worker-1", kind: "choose" },
          { label: "대상 유형", value: "인터넷", kind: "choose" },
          { label: "대상 포트", value: "443" },
          { label: "경로 생성 및 분석", kind: "click", note: "worker-1이 Running이 된 뒤에" },
        ],
        path: "/vpc/reachability/create",
        target: '[data-tour="path-form"]',
        side: "left",
        isDone: ({ project, topo }) => {
          const subnets = new Set(natInstanceSubnets(topo).map((s) => s.id));
          return project.networkPaths.some(
            (p) =>
              p.request.source.kind === "resource" &&
              subnets.has(topo.subnetOf(p.request.source.resourceId) ?? "") &&
              p.request.destination.kind === "internet" &&
              simulateWithTopology(topo, p.request).outcome === "success",
          );
        },
      },
      {
        id: "cost",
        title: "⑧ 비용 비교",
        body: [
          "가상 비용 화면에서 같은 가정 단가로 NAT 게이트웨이와 NAT 인스턴스의 한 달 비용 비교. 사용량 가정(처리 데이터 GB)을 바꾸면 달라지는 차이도 확인 가능",
          "숫자는 교육용 가정값이고 실제 요금 아님",
        ],
        path: "/billing",
        target: '[data-testid="nat-cost-comparison"]',
        side: "top",
      },
      {
        id: "done",
        title: "NAT 인스턴스 구성 완료",
        body: [
          "퍼블릭 서브넷의 EC2 + NAT 설정 스크립트 + 소스/대상 확인 중지 + 0.0.0.0/0 → 인스턴스 경로로 NAT 게이트웨이 없이 프라이빗 서버의 외부 통신 구성 완료",
          "다음 도전: 소스/대상 확인을 다시 켜거나 NAT 인스턴스 중지 후 다시 분석해 막히는 단계와 이유 확인(중지하면 경로가 Blackhole로 바뀜). 운영 환경에서는 장애 대비를 위해 NAT 게이트웨이 고려",
        ],
      },
    ],
  },
  {
    ...TUTORIAL_TOPICS["lambda-schedule"],
    steps: [
      {
        id: "intro",
        title: "만들 구성",
        body: [
          "Lambda 함수는 서버를 켜 두지 않고 호출이 올 때만 코드 실행. 'EventBridge Scheduler 일정'을 붙이면 '5분마다', '평일 9시'처럼 정해진 시각에 자동 호출",
          "순서: ① 함수 만들기(실행 역할 자동 생성) → ② 테스트 호출 → ③ 일정 만들기 → ④ 다음 실행 시각 확인 → ⑤ 지표 확인 → ⑥ 오류 경보 만들기",
          "이 시뮬레이터는 코드를 실행하지 않음. 실행 역할·네트워크·코드 템플릿으로 결과를 계산하고, 일정은 실행 시각을 계산해 지표와 가상 비용에 반영",
        ],
      },
      {
        id: "function",
        title: "① 함수 만들기",
        body: [
          "함수는 실행 역할(IAM 역할)의 임시 자격 증명으로 실행. '기본 Lambda 권한을 가진 새 역할 생성'을 고르면 CloudWatch Logs에 로그를 쓰는 권한만 있는 역할도 함께 생성",
          "VPC 밖의 Lambda는 AWS가 관리하는 네트워크로 인터넷에 나가므로 인터넷 API를 호출하는 함수는 VPC 연결 불필요",
        ],
        task: "함수 이름 health-check, 런타임 Node.js 22.x, 권한 '새 역할 생성', 코드 템플릿 '외부 API 호출' 선택 → '함수 생성' 클릭 (VPC는 비워 둠)",
        todo: [
          { label: "함수 이름", value: "health-check" },
          { label: "런타임", value: "Node.js 22.x", kind: "choose" },
          { label: "실행 역할", value: "기본 Lambda 권한을 가진 새 역할 생성", kind: "choose" },
          { label: "코드 템플릿", value: "외부 API 호출", kind: "choose" },
          { label: "함수 생성", kind: "click", note: "VPC는 비워 둠" },
        ],
        path: "/lambda/functions/create",
        target: '[data-tour="lambda-form"]',
        side: "left",
        isDone: ({ topo }) => !!tutorialFunction(topo),
      },
      {
        id: "test",
        title: "② 테스트 호출",
        body: [
          "테스트 탭에서 이벤트 JSON을 넣고 '테스트'를 누르면 함수를 한 번 호출한 결과(응답, 실행 시간, REPORT 로그)와 '왜 이런 결과인가요?' 근거 표시",
          "결과는 계산한 가상 값이고 저장하지 않음. 실행 역할 삭제나 제한 시간 단축에 따른 결과 변화도 실험 가능",
        ],
        task: "함수 화면 위쪽 '테스트' 탭 열기 → 이벤트 JSON은 그대로 두고 '테스트' 버튼 클릭 → 결과 확인",
        todo: [
          { label: "테스트", kind: "click", note: "함수 화면 위쪽의 탭" },
          { label: "테스트", kind: "click", note: "이벤트 JSON 옆의 버튼" },
        ],
        path: ({ topo }) => {
          const fn = tutorialFunction(topo);
          return fn ? `/lambda/functions/${fn.id}?tab=test` : "/lambda/functions";
        },
        target: '[role="tablist"][aria-label="함수 탭"]',
        side: "bottom",
      },
      {
        id: "schedule",
        title: "③ 일정 만들기",
        body: [
          "일정은 실행 역할을 맡아 함수를 호출. 이 역할은 scheduler.amazonaws.com을 신뢰하고 함수의 lambda:InvokeFunction을 허용해야 함. '이 일정에 대한 새 역할 만들기'를 고르면 함수 하나만 호출하는 역할 자동 생성",
          "rate(1 minute)은 1분마다, rate(5 minutes)는 5분마다. 값이 1이면 단수(minute)로 작성. 결과를 바로 보려면 1분 주기 권장",
        ],
        task: "이름 health-every-minute, 일정 표현식 rate(1 minute), 시간대 Asia/Seoul, 대상 Lambda 함수 health-check, 실행 역할 '새 역할 만들기' → '일정 생성' 클릭",
        todo: [
          { label: "일정 이름", value: "health-every-minute" },
          { label: "일정 표현식", value: "rate(1 minute)" },
          { label: "시간대", value: "Asia/Seoul", kind: "choose" },
          { label: "Lambda 함수", value: "health-check", kind: "choose" },
          { label: "실행 역할", value: "이 일정에 대한 새 역할 만들기", kind: "choose" },
          { label: "일정 생성", kind: "click" },
        ],
        path: ({ topo }) => {
          const fn = tutorialFunction(topo);
          return fn ? `/eventbridge/schedules/create?target=${fn.id}` : "/eventbridge/schedules/create";
        },
        target: '[data-tour="schedule-form"]',
        side: "left",
        isDone: ({ topo }) => !!tutorialSchedule(topo),
      },
      {
        id: "next-runs",
        title: "④ 다음 실행 시각 확인",
        body: [
          "일정 화면에서 '다음 실행 10회'와 'Scheduler가 함수를 호출할 수 있음' 확인. cron 일정은 시간대를 UTC로 바꾸면 실행 시각이 9시간 달라지는 것도 확인 가능",
          "rate 일정은 일정을 만든 시각부터 주기를 셈",
        ],
        path: ({ topo }) => {
          const s = tutorialSchedule(topo);
          return s ? `/eventbridge/schedules/${s.id}` : "/eventbridge/schedules";
        },
        target: '[data-testid="schedule-invoke"]',
        side: "bottom",
      },
      {
        id: "monitor",
        title: "⑤ 지표 확인",
        body: [
          "Lambda는 호출이 있을 때만 지표를 보냄. 일정이 실행될 때마다 Invocations(호출 수) 증가, 오류가 나면 Errors 증가. 1분 일정이면 1~2분 뒤 그래프에 점 표시",
          "코드 탭의 '가상 실행 값'에서 가상 오류 비율을 올리면 Errors 지표 생성 가능",
        ],
        path: ({ topo }) => {
          const fn = tutorialFunction(topo);
          return fn ? `/lambda/functions/${fn.id}?tab=monitor` : "/lambda/functions";
        },
      },
      {
        id: "alarm",
        title: "⑥ 오류 경보 만들기",
        body: ["함수 실패를 바로 알 수 있도록 AWS/Lambda 네임스페이스의 Errors(합계) > 0 경보 생성. 알림은 콘솔 안에만 표시, 외부 전송 없음"],
        task: "지표 Errors, 통계 합계, 조건 '보다 큼' 0 → 이름 지정 → 경보 생성",
        todo: [
          { label: "지표 이름", value: "Errors", kind: "choose" },
          { label: "통계", value: "합계 (Sum)", kind: "choose" },
          { label: "임계값", value: "0", note: "조건은 '보다 큼'" },
          { label: "다음", kind: "click" },
          { label: "다음", kind: "click" },
          { label: "경보 이름", value: "health-check-errors" },
          { label: "다음", kind: "click" },
          { label: "경보 생성", kind: "click" },
        ],
        path: ({ topo }) => {
          const fn = tutorialFunction(topo);
          return fn ? `/cloudwatch/alarms/create?ns=AWS/Lambda&metric=Errors&resource=${fn.id}` : "/cloudwatch/alarms/create?ns=AWS/Lambda&metric=Errors";
        },
        isDone: ({ project }) => project.services.cloudwatch.alarms.some((a) => a.metric.namespace === "AWS/Lambda"),
      },
      {
        id: "done",
        title: "일정 실행 서버리스 함수 완성",
        body: [
          "실행 역할(lambda.amazonaws.com), 일정 실행 역할(scheduler.amazonaws.com + lambda:InvokeFunction), 일정 표현식, 지표와 경보까지 서버리스 작업의 기본 흐름 실습 완료",
          "다음 도전: 함수를 VPC의 퍼블릭 서브넷에 연결한 뒤 테스트해 퍼블릭 IP가 없어 외부 API 호출이 시간 초과되는 이유 확인. EventBridge 규칙으로 'EC2 중지' 이벤트에 반응하는 함수 만들기",
        ],
      },
    ],
  },
];

export function tutorialById(id: string | null | undefined): Tutorial | undefined {
  return TUTORIALS.find((t) => t.id === id);
}

/** 판정 단계 중 완료된 개수 */
export function tutorialProgress(t: Tutorial, ctx: TutorialContext): { done: number; total: number } {
  const checks = t.steps.filter((s) => s.isDone);
  return { done: checks.filter((s) => s.isDone!(ctx)).length, total: checks.length };
}

/** 이어서 할 단계: 아직 완료하지 않은 첫 판정 단계 (하나도 안 했거나 모두 끝냈으면 처음부터) */
export function resumeStepIndex(t: Tutorial, ctx: TutorialContext): number {
  const progress = tutorialProgress(t, ctx);
  if (progress.done === 0 || progress.done === progress.total) return 0;
  const index = t.steps.findIndex((s) => s.isDone && !s.isDone(ctx));
  return index < 0 ? 0 : index;
}

export function resolveStepPath(step: TutorialStep, ctx: TutorialContext): string | null {
  if (!step.path) return null;
  return typeof step.path === "function" ? step.path(ctx) : step.path;
}
