/**
 * 리소스 이름 도움말 중 Name 태그가 아닌 경우.
 * VPC·서브넷·EC2 등은 이름이 'Name' 태그일 뿐이지만(NAME_TAG_HELP), 아래 리소스는 이름 자체가 리소스의 속성이다.
 */
import type { DocKey, FieldHelp } from "../types";

export const RESOURCE_NAME_HELP: Partial<Record<DocKey, FieldHelp>> = {
  "security-group": {
    title: "보안 그룹 이름 (GroupName)",
    meaning: "보안 그룹 자체의 이름. Name 태그와 별개로 만들 때 반드시 정하는 값",
    purpose: "규칙과 연결 대상을 볼 때 그룹의 용도 구분",
    values: "실제 AWS: 최대 255자, 같은 VPC 안에서 고유. 'sg-'로 시작 불가",
    realAws: "만든 뒤 그룹 이름 변경 불가(Name 태그는 따로 변경 가능). 이름은 트래픽 허용 여부와 무관",
    simulator: "캔버스와 목록에 보이는 이름. 쉬운 모드에서는 학습용으로 변경 가능. 허용 여부 계산에는 이름이 아니라 규칙만 사용",
    mistakes: ["이름을 web-sg로 지었지만 인바운드 규칙이 없어 아무 연결도 허용되지 않음"],
    example: "web-sg, alb-sg, db-sg",
  },
  alb: {
    title: "로드 밸런서 이름",
    meaning: "로드 밸런서의 고유 이름. DNS 이름의 앞부분에 사용",
    purpose: "여러 로드 밸런서를 구분하고, DNS 이름만 보고도 서비스를 알아볼 수 있게 함",
    values: "실제 AWS: 리전 안에서 고유, 최대 32자, 영문·숫자·하이픈 (하이픈으로 시작하거나 끝날 수 없음)",
    realAws: "만든 뒤 이름 변경 불가. DNS 이름은 '이름-임의값.리전.elb.amazonaws.com' 형식",
    simulator: "가상 DNS 이름(이름-숫자.ap-northeast-2.elb.playground.local)의 앞부분에 사용. 쉬운 모드에서는 변경 가능, 요청 전달 계산과는 무관",
    mistakes: ["이름에 public을 넣으면 인터넷에서 접근된다고 착각함 — 접근 범위는 체계(Scheme)와 서브넷이 결정"],
    example: "web-alb",
  },
  "target-group": {
    title: "대상 그룹 이름",
    meaning: "대상 그룹의 고유 이름. 리스너와 규칙에서 전달 대상을 고를 때 이 이름으로 구분",
    purpose: "같은 로드 밸런서 뒤의 여러 서비스(web, api 등) 구분",
    values: "실제 AWS: 리전 안에서 고유, 최대 32자, 영문·숫자·하이픈",
    realAws: "만든 뒤 이름 변경 불가. 이름은 전달·헬스 체크 동작과 무관",
    simulator: "표시용 이름. 쉬운 모드에서는 변경 가능, 전달·헬스 체크 계산에는 쓰지 않음",
    mistakes: ["이름이 비슷한 대상 그룹을 리스너에 잘못 연결함 — 프로토콜:포트와 등록된 대상을 함께 확인"],
    example: "web-tg (HTTP:80), api-tg (HTTP:8080)",
  },
  rds: {
    title: "DB 인스턴스 식별자",
    meaning: "DB 인스턴스의 고유 이름. 엔드포인트 주소의 앞부분에 사용",
    purpose: "여러 데이터베이스를 구분하고, 애플리케이션이 접속할 엔드포인트를 알아볼 수 있게 함",
    values: "실제 AWS: 계정·리전 안에서 고유, 영문자로 시작, 최대 63자, 영문 소문자·숫자·하이픈",
    realAws: "변경은 가능하지만 엔드포인트 주소도 바뀌어 애플리케이션의 접속 설정을 함께 고쳐야 함",
    simulator: "가상 엔드포인트(식별자.c숫자.ap-northeast-2.rds.playground.local)의 앞부분에 사용. 실제 DB와 DNS는 없음",
    mistakes: ["식별자를 바꾼 뒤 애플리케이션이 예전 엔드포인트로 접속하려 함"],
    example: "orders-db",
  },
  lambda: {
    title: "함수 이름 (FunctionName)",
    meaning: "Lambda 함수의 고유 이름. 함수 ARN의 마지막 부분으로, 호출·권한 정책에서 함수를 가리킴",
    purpose: "여러 함수를 구분하고, IAM 정책과 일정·규칙이 가리키는 함수를 알아볼 수 있게 함",
    values: "실제 AWS: 리전 안에서 고유, 최대 64자, 영문·숫자·하이픈(-)·밑줄(_)",
    realAws: "만든 뒤 이름 변경 불가. 이름을 바꾸려면 새 함수를 만들고 트리거와 권한을 옮겨야 함",
    simulator: "함수 ARN(arn:aws:lambda:ap-northeast-2:가상계정:function:이름)에 쓰이므로, 쉬운 모드에서 이름을 바꾸면 이름으로 함수를 가리키던 IAM 정책·리소스 기반 정책이 더는 맞지 않음",
    mistakes: ["IAM 정책의 Resource에 함수 이름을 잘못 적어 lambda:InvokeFunction이 거부됨"],
    example: "daily-report",
  },
  "db-subnet-group": {
    title: "DB 서브넷 그룹 이름",
    meaning: "DB 서브넷 그룹의 고유 이름. RDS를 만들 때 이 이름으로 그룹 선택",
    purpose: "DB를 둘 서브넷 묶음(예: 프라이빗 DB 서브넷 2개) 구분",
    values: "실제 AWS: 최대 255자, 영문·숫자·공백·마침표·밑줄·하이픈. 'default' 사용 불가",
    realAws: "만든 뒤 이름 변경 불가. 설명과 포함할 서브넷만 변경 가능",
    simulator: "표시용 이름. 쉬운 모드에서는 변경 가능, DB 배치 계산에는 이름이 아니라 포함된 서브넷만 사용",
    mistakes: ["이름에 private를 넣었지만 실제로는 퍼블릭 서브넷이 포함됨"],
    example: "db-private-subnets",
  },
};
