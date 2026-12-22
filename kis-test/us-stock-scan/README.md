# 미국주식 스캔 (S&P 500 + 나스닥 100)

- `us_scan.py` — 진입점. 기본은 미리보기(텔레그램·Supabase·상태 파일 안 건드림). `--send` 일 때만 발송.
- `us_signals.py` — kis-test/scanner.py 의 11개 지표 detect_signals 를 그대로 복사(Supabase import 없이).
- `price_action_runner.mjs` — 차트분석기 `src/utils/priceAction.js` 를 그대로 node 로 실행.
  판정: BOS 돌파 완료 + 현재가 눌림목 구간 ±1% + 1차 손익비(구간 중간값 기준) ≥ 1.5. 돌파 거래량은 ✓/⚠️ 표시만.
- `us_finance.py` — SEC EDGAR companyconcept, 전역 초당 10요청 이하, 24시간 캐시.
- 미국 정규장이 진행 중이면(16:30 ET 전) 오늘 봉은 빼고 직전 완성 봉을 대상 거래일로 쓴다.

실행: `python us_scan.py` (Python 3.10+, node 18+, `pip install finance-datareader pandas requests lxml`)
