export const firebaseConfig = {
  apiKey: "AIzaSyA4R211WxZSMDdY7O0PeOFAg3eEYvfYXmk",
  authDomain: "fvs-mem.firebaseapp.com",
  projectId: "fvs-mem",
  storageBucket: "fvs-mem.firebasestorage.app",
  messagingSenderId: "400912934541",
  appId: "1:400912934541:web:2975a7d78fb52bbb14a4c4"
};

export const EMAIL_DOMAIN = "fvs-sales.com";

// 입력창 선택지 (DB 출처는 '슈퍼 관리자 > DB 출처 설정' 화면에서 관리합니다)
export const OPTIONS = {
  status: ["실시간", "구디비"],
  contractType: ["신규", "업셀"],
  grades: ["실버", "골드", "다이아", "밸류업"]
};

// DB 출처 설정을 아직 저장하지 않았을 때 쓰는 기본값
export const DEFAULT_DB = {
  realtime: ["젠서버", "퍼미션", "개인DB", "개인", "급등포착훈련소"],
  old: ["GDN", "X", "gdn", "강남개미", "강남주식연구소", "강대표", "개인디비", "공박사", "공박사의심층분석", "구디비", "기타", "노준영정회원", "동학개미", "랜카", "마스터최", "머니코드", "머니코드김대표", "머니플로우", "박프로의 심층분석", "박프로의심층분석", "상한가투자교실", "성공투자연구소", "신민규", "압구정주식연구소", "양프로", "여의도", "여의도세력들", "오늘의급등주식", "오이사 이관", "오이사정회원", "유튜브광고배너", "유프로의급등시그널", "이순신", "잘될주식", "장선생의고급투자", "주대장", "주모세", "주세모", "주식또바기", "주식백서", "주식의달인", "주식인사이트제왕", "주식차트분석", "주식톡톡", "주식홀인원", "지인", "차프로", "천이서", "천이서주식TV", "천이서주식tv", "청담주식연구소", "칸트", "탑클래스경제", "퇴사자", "투자의달인", "투자의민족", "퍼미션 디비", "퍼미션/진이", "프로의 시황노트", "호랑이극장"]
};
