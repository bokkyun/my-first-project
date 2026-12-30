#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
KIS 실전 소액 자동매매 실행기 (한국투자증권 OpenAPI)
=====================================================

Supabase `signals` 테이블의 당일 국내주식(KOSPI/KOSDAQ) 신호 중
MIN_SIGNALS(기본 5)건 이상 포착된 종목을 신호 많은 순으로 골라
ORDER_AMOUNT_KRW(기본 200,000원)만큼 시장가 매수하고,
보유 종목은 paper_trader.py 와 같은 규칙(손절 -8%, 익절 +15%,
트레일링 고점 대비 -5%, 시간청산 10거래일)으로 시장가 매도한다.

실행 모드
  check_balance : 잔고 조회만 (TTTC8434R) + 텔레그램 요약
  dry_run       : 잔고 + 당일 신호 + 매수/청산 예정 내역 계산만 (주문 API 미호출)
  live          : 실제 주문. LIVE_TRADING_ENABLED == "true" 일 때만 동작.
                  (그 값이 "true"가 아니면 어떤 주문 API 도 호출하지 않는다)

안전장치
  · 기본 모드는 check_balance (주문 없음)
  · live 라도 LIVE_TRADING_ENABLED != "true" 이면 코드 레벨에서 차단
  · KRX 휴장일(주말·공휴일·12/31) 및 정규장 주문시간(09:00~15:20 KST) 밖이면 주문 없음
  · 이미 보유 중 / 당일 이미 주문한 종목은 중복 매수 금지
  · 기존 보유 보호 종목(EXCLUDE_SELL_CODES, 기본 "394420,424980")은 손절·익절·
    트레일링·시간청산 평가를 모두 건너뛰고, _place_order() 에서도 매도 주문 API 를
    호출하지 않는다(이중 안전장치)
  · 하루 최대 MAX_DAILY_BUYS(5)종목, 종목당 ORDER_AMOUNT_KRW(200,000원)
  · 1주 가격이 MAX_PRICE_PER_SHARE(300,000원) 초과 시 스킵
  · 계좌번호·토큰·앱키·시크릿은 로그/텔레그램에 절대 출력하지 않는다(마스킹)

사용 예)
  python scripts/kis_live_trader.py --mode check_balance
  python scripts/kis_live_trader.py --mode dry_run
  python scripts/kis_live_trader.py --mode live       # LIVE_TRADING_ENABLED=true 일 때만 주문
"""

from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time as dtime, timedelta, timezone
from pathlib import Path

import requests

# ──────────────────────────────────────────────
# 상수 / 경로
# ──────────────────────────────────────────────
KST = timezone(timedelta(hours=9))
BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CACHE_DIR = Path(os.environ.get("KIS_CACHE_DIR") or (BASE_DIR / ".kis_cache"))
DEFAULT_TOKEN_CACHE = Path(os.environ.get("KIS_TOKEN_CACHE_PATH") or (DEFAULT_CACHE_DIR / "kis_token.json"))
KIS_BASE_URL = os.environ.get("KIS_BASE_URL") or "https://openapi.koreainvestment.com:9443"
MARKETS = ["KOSPI", "KOSDAQ"]
ORDER_WINDOW_START = dtime(9, 0, 0)
ORDER_WINDOW_END = dtime(15, 20, 0)  # 시장가 주문 가능 시간(정규장) 안쪽

# 기존 보유 보호(매도 제외) 기본값 — 리센스메디컬, 마이크로투나노
DEFAULT_EXCLUDE_SELL_CODES = ("394420", "424980")

_SECRET_ENV_NAMES = (
    "KIS_APP_KEY",
    "KIS_APP_SECRET",
    "KIS_ACCOUNT_NO",
    "SUPABASE_SERVICE_ROLE_KEY",
    "TELEGRAM_BOT_TOKEN",
)


# ──────────────────────────────────────────────
# 설정
# ──────────────────────────────────────────────
def _env_bool(value, default: bool) -> bool:
    if value is None or str(value).strip() == "":
        return default
    return str(value).strip().lower() in ("1", "true", "yes", "y", "on")


def _env_int(env, name: str, default: int) -> int:
    raw = env.get(name)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return int(float(str(raw).replace(",", "").strip()))
    except ValueError:
        return default


def _env_float(env, name: str, default: float) -> float:
    raw = env.get(name)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return float(str(raw).replace(",", "").strip())
    except ValueError:
        return default


def _parse_code_list(raw) -> tuple[str, ...]:
    """'394420, 424980' → ('394420', '424980') (순서 유지·중복 제거)."""
    out: list[str] = []
    for part in re.split(r"[,;\s]+", str(raw or "")):
        code = part.strip()
        if code and code not in out:
            out.append(code)
    return tuple(out)


@dataclass
class Config:
    order_amount_krw: int = 200_000
    max_price_per_share: int = 300_000
    max_daily_buys: int = 5
    min_signals: int = 5
    stop_loss: float = -0.08
    take_profit: float = 0.15
    trail_from_peak: float = -0.05
    max_hold_days: int = 10
    exclude_etf: bool = True
    live_trading_enabled: bool = False
    signal_date: str | None = None  # YYYY-MM-DD override (기본: 오늘 KST)
    exclude_sell_codes: tuple[str, ...] = DEFAULT_EXCLUDE_SELL_CODES  # 기존 보유 보호(매도 제외)

    def is_sell_protected(self, code: str) -> bool:
        """기존 보유 보호 잠금 종목인지 여부(매도 평가·주문 모두 제외)."""
        return str(code or "").strip() in {str(c) for c in (self.exclude_sell_codes or ())}

    @classmethod
    def from_env(cls, env=None) -> "Config":
        e = os.environ if env is None else env
        # LIVE_TRADING_ENABLED 는 오직 소문자 "true" 일 때만 켜진다(명시적 동의).
        live = str(e.get("LIVE_TRADING_ENABLED", "")).strip() == "true"
        raw_exclude = e.get("EXCLUDE_SELL_CODES")
        exclude_sell_codes = (_parse_code_list(raw_exclude)
                              if str(raw_exclude or "").strip() else DEFAULT_EXCLUDE_SELL_CODES)
        return cls(
            order_amount_krw=_env_int(e, "ORDER_AMOUNT_KRW", 200_000),
            max_price_per_share=_env_int(e, "MAX_PRICE_PER_SHARE", 300_000),
            max_daily_buys=_env_int(e, "MAX_DAILY_BUYS", 5),
            min_signals=_env_int(e, "MIN_SIGNALS", 5),
            stop_loss=-abs(_env_float(e, "STOP_LOSS_PCT", 8.0)) / 100.0,
            take_profit=abs(_env_float(e, "TAKE_PROFIT_PCT", 15.0)) / 100.0,
            trail_from_peak=-abs(_env_float(e, "TRAIL_FROM_PEAK_PCT", 5.0)) / 100.0,
            max_hold_days=_env_int(e, "MAX_HOLD_DAYS", 10),
            exclude_etf=_env_bool(e.get("EXCLUDE_ETF"), True),
            live_trading_enabled=live,
            signal_date=(str(e.get("SIGNAL_DATE") or "").strip() or None),
            exclude_sell_codes=exclude_sell_codes,
        )


# ──────────────────────────────────────────────
# 마스킹 / 정리 유틸
# ──────────────────────────────────────────────
def _to_int(value, default: int = 0) -> int:
    try:
        s = str(value).replace(",", "").strip()
        if s in ("", "-", "None", "null"):
            return default
        return int(float(s))
    except (TypeError, ValueError):
        return default


def _to_float(value, default: float = 0.0) -> float:
    try:
        s = str(value).replace(",", "").strip()
        if s in ("", "-", "None", "null"):
            return default
        return float(s)
    except (TypeError, ValueError):
        return default


def mask_account(value: str) -> str:
    """계좌번호 마스킹: 앞 2자리/뒤 2자리 외에는 * (하이픈 제거)."""
    digits = re.sub(r"\D", "", str(value or ""))
    if len(digits) < 6:
        return "****"
    return f"{digits[:2]}{'*' * (len(digits) - 4)}{digits[-2:]}"


def mask_token(token: str) -> str:
    s = str(token or "")
    if len(s) < 10:
        return "***"
    return f"{s[:4]}…{s[-2:]}"


def sanitize(text) -> str:
    """로그·오류 문자열에 비밀값이 섞여 나가지 않게 지운다."""
    s = str(text)
    for name in _SECRET_ENV_NAMES:
        v = os.environ.get(name, "")
        if v and len(v) >= 4:
            s = s.replace(v, "***")
            if name == "KIS_ACCOUNT_NO":
                digits = re.sub(r"\D", "", v)
                if digits:
                    s = s.replace(digits, "***")
    s = re.sub(r"(Bearer\s+)[A-Za-z0-9._\-]+", r"\1***", s)
    return s


def sanitize_error(exc: Exception) -> str:
    if isinstance(exc, KISApiError):
        return sanitize(exc.detail())
    return sanitize(f"{type(exc).__name__}: {exc}")


def won(x) -> str:
    try:
        return f"{float(x):,.0f}원"
    except (TypeError, ValueError):
        return "-"


def pct(x) -> str:
    try:
        return f"{float(x) * 100:+.2f}%"
    except (TypeError, ValueError):
        return "-"


def parse_account_no(raw: str) -> tuple[str, str]:
    """계좌번호 → (CANO 8자리, ACNT_PRDT_CD 2자리).

    '12345678-01', '1234567801', '12345678' 형태를 모두 허용한다.
    """
    s = str(raw or "").strip()
    if not s:
        raise ValueError("KIS_ACCOUNT_NO 가 비어 있습니다")
    if "-" in s:
        parts = [p for p in s.split("-") if p]
        if len(parts) == 2 and len(parts[0]) == 8 and len(parts[1]) == 2 and all(p.isdigit() for p in parts):
            return parts[0], parts[1]
        s = "".join(parts)
    digits = re.sub(r"\D", "", s)
    if not digits.isdigit() or len(digits) not in (8, 10):
        raise ValueError("KIS_ACCOUNT_NO 형식이 올바르지 않습니다(8자리 또는 10자리 숫자)")
    if len(digits) == 8:
        return digits, "01"
    return digits[:8], digits[8:10]


# ──────────────────────────────────────────────
# KRX 거래일 달력 (src/data/marketSchedule.js 의 KRX_HOLIDAYS 를 그대로 사용)
# ──────────────────────────────────────────────
_SCHEDULE_JS = BASE_DIR / "src" / "data" / "marketSchedule.js"

# marketSchedule.js 를 읽지 못할 때를 위한 내장 사본 (2026-12-26 확인)
_EMBEDDED_KRX_HOLIDAYS = {
    "2026-01-01": "신정", "2026-02-16": "설날", "2026-02-17": "설날", "2026-02-18": "설날",
    "2026-03-02": "삼일절 대체휴일", "2026-05-01": "근로자의날", "2026-05-05": "어린이날",
    "2026-05-25": "석가탄신일 대체휴일", "2026-06-03": "임시공휴일", "2026-07-17": "제헌절",
    "2026-08-17": "광복절 대체휴일", "2026-09-24": "추석", "2026-09-25": "추석",
    "2026-10-05": "개천절 대체휴일", "2026-10-09": "한글날", "2026-12-25": "성탄절",
    "2026-12-31": "연말휴장일",
    "2027-01-01": "신정", "2027-02-08": "설날", "2027-02-09": "설날 대체휴일",
    "2027-03-01": "삼일절", "2027-05-03": "노동절 대체휴일", "2027-05-05": "어린이날",
    "2027-05-13": "석가탄신일", "2027-07-19": "제헌절 대체휴일", "2027-08-16": "광복절 대체휴일",
    "2027-09-14": "추석", "2027-09-15": "추석", "2027-09-16": "추석",
    "2027-10-04": "개천절 대체휴일", "2027-10-11": "한글날 대체휴일",
    "2027-12-27": "성탄절 대체휴일", "2027-12-31": "연말휴장일",
}

_HOLIDAY_CACHE: dict[str, str] | None = None


def load_krx_holidays(path: Path | None = None) -> dict[str, str]:
    """{'YYYY-MM-DD': 이름} — marketSchedule.js 의 KRX_HOLIDAYS + 내장 사본."""
    holidays = dict(_EMBEDDED_KRX_HOLIDAYS)
    p = Path(path) if path else _SCHEDULE_JS
    try:
        txt = p.read_text(encoding="utf-8")
        m = re.search(r"export const KRX_HOLIDAYS\s*=\s*\[(.*?)\n\];", txt, re.S)
        if m:
            for ymd, name in re.findall(r"\[\s*'(\d{4}-\d{2}-\d{2})'\s*,\s*'([^']*)'", m.group(1)):
                holidays[ymd] = name or "휴장일"
    except OSError:
        pass
    return holidays


def krx_holidays() -> dict[str, str]:
    global _HOLIDAY_CACHE
    if _HOLIDAY_CACHE is None:
        _HOLIDAY_CACHE = load_krx_holidays()
    return _HOLIDAY_CACHE


def is_krx_trading_day(d: date, holidays: dict[str, str] | None = None) -> tuple[bool, str]:
    """(개장 여부, 사유). 주말·공휴일·12/31 은 휴장."""
    if d.weekday() >= 5:
        return False, "주말"
    ymd = d.isoformat()
    h = krx_holidays() if holidays is None else holidays
    if ymd in h:
        return False, h[ymd]
    if d.month == 12 and d.day == 31:
        return False, "연말휴장일(12/31 스킵)"
    return True, "개장일"


def count_trading_days_after(start: date, end: date, holidays: dict[str, str] | None = None) -> int:
    """start 다음 거래일부터 end 까지의 거래일 수 (start < d <= end)."""
    if end <= start:
        return 0
    n = 0
    cur = start + timedelta(days=1)
    while cur <= end:
        ok, _ = is_krx_trading_day(cur, holidays)
        if ok:
            n += 1
        cur += timedelta(days=1)
    return n


def in_live_order_window(now_kst: datetime) -> bool:
    t = now_kst.timetz().replace(tzinfo=None) if now_kst.tzinfo else now_kst.time()
    return ORDER_WINDOW_START <= t <= ORDER_WINDOW_END


# ──────────────────────────────────────────────
# 종목/신호 로직 (순수 함수)
# ──────────────────────────────────────────────
_ETF_PREFIXES = (
    "KODEX", "TIGER", "ARIRANG", "RISE", "KBSTAR", "KOSEF", "HANARO", "TIMEFOLIO",
    "SOL ", "ACE ", "PLUS ", "BNK ", "WOORI ", "1Q ", "히어로즈", "마이티", "파워",
    "마이다스", "삼성KODEX", "미래에셋",
)
_ETF_KEYWORDS = ("ETF", "ETN", "레버리지", "인버스", "합성")


def is_etf(name: str) -> bool:
    """종목명 기준 ETF/ETN 여부."""
    n = str(name or "").strip().upper()
    if not n:
        return False
    if any(k in n for k in _ETF_KEYWORDS):
        return True
    return any(n.startswith(p.upper()) for p in _ETF_PREFIXES)


def compute_buy_qty(price: int, order_amount_krw: int) -> int:
    """종목당 금액으로 살 수 있는 정수 주수."""
    if price is None or price <= 0 or order_amount_krw <= 0:
        return 0
    return int(order_amount_krw // price)


def build_candidates(day_rows: list[dict], cfg: Config) -> dict:
    """당일 신호 rows → 후보 분석(paper_trader.pick_candidates 와 같은 정렬: 신호 많은 순 → 코드 오름차순)."""
    cnt = Counter(r["code"] for r in day_rows)
    meta: dict[str, dict] = {}
    names_by_code: dict[str, list[str]] = defaultdict(list)
    for r in day_rows:
        meta[r["code"]] = r
        sig_name = r.get("signal_name") or r.get("signal_type") or ""
        if sig_name and sig_name not in names_by_code[r["code"]]:
            names_by_code[r["code"]].append(sig_name)

    above = [(code, n) for code, n in cnt.items() if n >= cfg.min_signals]
    above.sort(key=lambda x: (-x[1], x[0]))

    candidates = []
    etf_excluded = 0
    for code, n in above:
        m = meta[code]
        if cfg.exclude_etf and is_etf(m.get("name", "")):
            etf_excluded += 1
            continue
        candidates.append({
            "code": code,
            "name": (m.get("name") or code).strip(),
            "market": m.get("market") or "",
            "signal_count": n,
            "signals": names_by_code[code],
        })
    return {
        "total_rows": len(day_rows),
        "distinct_codes": len(cnt),
        "above_threshold": len(above),
        "etf_excluded": etf_excluded,
        "candidates": candidates,
    }


def split_candidates(candidates: list[dict], held_codes=(), bought_today=()) -> tuple[list[dict], list[tuple[dict, str]]]:
    """보유 중/당일 매수 종목을 제외한 매수 가능 후보와 제외 사유 목록."""
    held = {str(c) for c in held_codes}
    bought = {str(c) for c in bought_today}
    tradable: list[dict] = []
    skipped: list[tuple[dict, str]] = []
    for c in candidates:
        if c["code"] in held:
            skipped.append((c, "이미 보유 중"))
        elif c["code"] in bought:
            skipped.append((c, "당일 이미 매수"))
        else:
            tradable.append(c)
    return tradable, skipped


def plan_buy(candidate: dict, price: int | None, cfg: Config, remaining_cash: int) -> dict:
    """후보 1건의 매수 계획(수량·금액) 또는 스킵 사유."""
    if price is None or price <= 0:
        return {"action": "skip", "qty": 0, "amount": 0, "reason": "현재가 조회 실패"}
    if price > cfg.max_price_per_share:
        return {
            "action": "skip", "qty": 0, "amount": 0,
            "reason": f"주당 가격 {price:,}원 > 최대 {cfg.max_price_per_share:,}원",
        }
    qty = compute_buy_qty(price, cfg.order_amount_krw)
    if qty < 1:
        return {
            "action": "skip", "qty": 0, "amount": 0,
            "reason": f"1주 가격({price:,}원)이 주문금액({cfg.order_amount_krw:,}원)보다 큼",
        }
    amount = qty * price
    if amount > remaining_cash:
        return {
            "action": "skip", "qty": qty, "amount": amount,
            "reason": f"주문가능금액 부족({amount:,}원 > {remaining_cash:,}원)",
        }
    return {"action": "buy", "qty": qty, "amount": amount, "reason": ""}


def evaluate_exit(entry_price: float, current_price: float, peak_price: float, hold_days: int,
                  cfg: Config) -> dict | None:
    """paper_trader.check_exit 와 같은 청산 규칙(일중 저가/고가 대신 현재가로 판정).

    반환: {"reason_code", "reason", "price"} 또는 None(계속 보유)
    """
    if not entry_price or entry_price <= 0 or not current_price or current_price <= 0:
        return None
    entry = float(entry_price)
    cur = float(current_price)
    eps = 1e-9

    # 1) 손절 (매수가 대비 -8% 이하)
    if cur <= entry * (1.0 + cfg.stop_loss) + eps:
        return {"reason_code": "stop", "reason": f"손절({cfg.stop_loss * 100:.0f}%)", "price": cur}
    # 2) 익절 (매수가 대비 +15% 이상)
    if cur >= entry * (1.0 + cfg.take_profit) - eps:
        return {"reason_code": "tp", "reason": f"익절(+{cfg.take_profit * 100:.0f}%)", "price": cur}
    # 3) 트레일링 (고점 대비 -5%, 트레일링 가격이 매수가보다 위일 때만)
    peak = max(float(peak_price or 0), cur)
    trail = peak * (1.0 + cfg.trail_from_peak)
    if peak > entry and trail > entry and cur <= trail + eps:
        return {"reason_code": "trail", "reason": f"트레일링 익절(고점 {peak:,.0f}원 대비 {cfg.trail_from_peak * 100:.0f}%)", "price": cur}
    # 4) 시간 청산
    if cfg.max_hold_days > 0 and hold_days >= cfg.max_hold_days:
        return {"reason_code": "time", "reason": f"시간청산({cfg.max_hold_days}거래일)", "price": cur}
    return None


def compute_peak(entry_price: float, current_price: float, bars: list[dict],
                 entry_date_ymd: str | None = None, fallback_days: int = 15) -> float:
    """보유 중 최고가: 진입일 이후 일봉 고가(없으면 최근 fallback_days 봉) + 현재가."""
    peak = max(float(entry_price or 0), float(current_price or 0))
    if bars:
        if entry_date_ymd:
            sel = [b["high"] for b in bars if str(b.get("date", "")) >= entry_date_ymd and b.get("high")]
        else:
            tail = sorted(bars, key=lambda b: str(b.get("date", "")))[-fallback_days:]
            sel = [b["high"] for b in tail if b.get("high")]
        if sel:
            peak = max(peak, float(max(sel)))
    return peak


# ──────────────────────────────────────────────
# KIS OpenAPI 클라이언트
# ──────────────────────────────────────────────
class KISApiError(RuntimeError):
    def __init__(self, message: str, *, rt_cd=None, msg_cd=None, msg1=None, status=None):
        super().__init__(sanitize(message))
        self.rt_cd = rt_cd
        self.msg_cd = msg_cd
        self.msg1 = msg1
        self.status = status

    def detail(self) -> str:
        parts = []
        if self.status is not None:
            parts.append(f"HTTP {self.status}")
        if self.rt_cd is not None:
            parts.append(f'rt_cd={self.rt_cd}')
        if self.msg_cd:
            parts.append(f"msg_cd={self.msg_cd}")
        if self.msg1:
            parts.append(f"msg1={self.msg1}")
        head = " ".join(parts)
        return sanitize(f"{head} | {self}" if head else str(self))


class KISClient:
    """한국투자증권 OpenAPI (실전 도메인 https://openapi.koreainvestment.com:9443)."""

    def __init__(self, app_key: str, app_secret: str, account_no: str, *,
                 base_url: str | None = None, token_cache_path: Path | None = None,
                 session=None, now_fn=None, timeout: int = 15,
                 token_cache_enabled: bool = True):
        if not app_key or not app_secret:
            raise ValueError("KIS_APP_KEY / KIS_APP_SECRET 이 비어 있습니다")
        self.app_key = app_key
        self.app_secret = app_secret
        self.cano, self.prdt = parse_account_no(account_no)
        self.account_raw = f"{self.cano}{self.prdt}"
        self.base_url = (base_url or KIS_BASE_URL).rstrip("/")
        self.token_cache_path = Path(token_cache_path) if token_cache_path else DEFAULT_TOKEN_CACHE
        self.token_cache_enabled = token_cache_enabled
        self._session = session or requests.Session()
        self._now_fn = now_fn or (lambda: datetime.now(KST))
        self.timeout = timeout
        self._token: str | None = None
        self._token_expires_at: datetime | None = None
        self.token_source: str | None = None  # "cache" | "new"
        self._app_fp = hashlib.sha256(self.app_key.encode("utf-8")).hexdigest()[:12]

    # ── 토큰 ────────────────────────────────
    def _now(self) -> datetime:
        n = self._now_fn()
        return n if n.tzinfo else n.replace(tzinfo=KST)

    def _load_cached_token(self) -> tuple[str, datetime] | None:
        if not self.token_cache_enabled:
            return None
        try:
            if not self.token_cache_path.exists():
                return None
            data = json.loads(self.token_cache_path.read_text(encoding="utf-8"))
            if data.get("app_fp") != self._app_fp:
                return None
            exp = datetime.fromisoformat(data["expires_at"])
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=KST)
            if self._now() < exp - timedelta(minutes=10):
                return data["access_token"], exp
        except Exception:
            return None
        return None

    def _save_cached_token(self, token: str, expires_at: datetime) -> None:
        if not self.token_cache_enabled:
            return
        try:
            self.token_cache_path.parent.mkdir(parents=True, exist_ok=True)
            self.token_cache_path.write_text(json.dumps({
                "access_token": token,
                "expires_at": expires_at.isoformat(),
                "app_fp": self._app_fp,
            }), encoding="utf-8")
            try:
                os.chmod(self.token_cache_path, 0o600)
            except OSError:
                pass
        except Exception:
            pass

    def _issue_token(self) -> tuple[str, datetime]:
        url = f"{self.base_url}/oauth2/tokenP"
        try:
            resp = self._session.post(
                url,
                headers={"content-type": "application/json"},
                json={"grant_type": "client_credentials", "appkey": self.app_key, "appsecret": self.app_secret},
                timeout=self.timeout,
            )
        except requests.RequestException as e:
            raise KISApiError(f"토큰 발급 요청 실패: {type(e).__name__}: {e}")
        try:
            body = resp.json()
        except Exception:
            raise KISApiError(f"토큰 발급 응답 파싱 실패 (HTTP {resp.status_code})", status=resp.status_code)
        token = body.get("access_token")
        if resp.status_code != 200 or not token:
            err_code = body.get("error_code") or body.get("msg_cd") or ""
            err_desc = body.get("error_description") or body.get("msg1") or ""
            raise KISApiError(
                f"토큰 발급 실패: [{err_code}] {err_desc}",
                status=resp.status_code, msg_cd=err_code or None, msg1=err_desc or None,
            )
        expires_in = _to_int(body.get("expires_in"), 86400)
        expires_at = self._now() + timedelta(seconds=expires_in)
        self._save_cached_token(token, expires_at)
        print(f"[KIS] 신규 접근토큰 발급 완료 (유효 {expires_in // 3600}시간, 토큰 값은 출력하지 않음)")
        return token, expires_at

    def get_access_token(self, force: bool = False) -> str:
        if not force and self._token and self._token_expires_at and self._now() < self._token_expires_at - timedelta(minutes=10):
            return self._token
        if not force:
            cached = self._load_cached_token()
            if cached:
                self._token, self._token_expires_at = cached
                self.token_source = "cache"
                print("[KIS] 캐시된 접근토큰 재사용 (파일 캐시)")
                return self._token
        token, exp = self._issue_token()
        self._token, self._token_expires_at = token, exp
        self.token_source = "new"
        return token

    def _invalidate_token(self) -> None:
        self._token = None
        self._token_expires_at = None
        try:
            if self.token_cache_enabled and self.token_cache_path.exists():
                data = json.loads(self.token_cache_path.read_text(encoding="utf-8"))
                if data.get("app_fp") == self._app_fp:
                    self.token_cache_path.unlink()
        except Exception:
            pass

    # ── 공통 요청 ────────────────────────────
    def _request(self, method: str, path: str, tr_id: str, *, params: dict | None = None,
                 body: dict | None = None, tr_cont: str = "", _retry_auth: bool = True):
        token = self.get_access_token()
        headers = {
            "content-type": "application/json; charset=utf-8",
            "authorization": f"Bearer {token}",
            "appkey": self.app_key,
            "appsecret": self.app_secret,
            "tr_id": tr_id,
            "custtype": "P",
        }
        if tr_cont:
            headers["tr_cont"] = tr_cont
        url = self.base_url + path
        try:
            resp = self._session.request(method, url, headers=headers, params=params, json=body, timeout=self.timeout)
        except requests.RequestException as e:
            raise KISApiError(f"KIS 요청 실패({tr_id}): {type(e).__name__}")
        try:
            data = resp.json()
        except Exception:
            raise KISApiError(f"KIS 응답 파싱 실패({tr_id}) (HTTP {resp.status_code})", status=resp.status_code)
        if not isinstance(data, dict):
            raise KISApiError(f"KIS 응답 형식 오류({tr_id}) (HTTP {resp.status_code})", status=resp.status_code)

        rt_cd = data.get("rt_cd")
        if rt_cd is not None and str(rt_cd) != "0":
            msg_cd = data.get("msg_cd")
            msg1 = data.get("msg1")
            if msg_cd == "EGW00123" and _retry_auth:
                # 접근토큰 만료 → 캐시 버리고 1회 재발급
                print("[KIS] 접근토큰 만료 응답(EGW00123) → 토큰 재발급 후 재시도")
                self._invalidate_token()
                self.get_access_token(force=True)
                return self._request(method, path, tr_id, params=params, body=body, tr_cont=tr_cont, _retry_auth=False)
            raise KISApiError(
                f"KIS 오류({tr_id}): [{msg_cd}] {msg1}",
                rt_cd=rt_cd, msg_cd=msg_cd, msg1=msg1, status=resp.status_code,
            )

        if resp.status_code >= 400:
            msg_cd = data.get("msg_cd") or data.get("error_code")
            msg1 = data.get("msg1") or data.get("error_description") or ""
            if msg_cd == "EGW00123" and _retry_auth:
                self._invalidate_token()
                self.get_access_token(force=True)
                return self._request(method, path, tr_id, params=params, body=body, tr_cont=tr_cont, _retry_auth=False)
            raise KISApiError(
                f"KIS HTTP {resp.status_code} ({tr_id}): [{msg_cd or ''}] {msg1}",
                rt_cd=rt_cd, msg_cd=msg_cd, msg1=msg1, status=resp.status_code,
            )

        if resp.status_code != 200:
            raise KISApiError(f"KIS HTTP {resp.status_code} ({tr_id})", status=resp.status_code, rt_cd=rt_cd)
        return data, resp.headers

    # ── 잔고 조회: TTTC8434R ─────────────────
    def get_balance(self) -> dict:
        path = "/uapi/domestic-stock/v1/trading/inquire-balance"
        base_params = {
            "CANO": self.cano, "ACNT_PRDT_CD": self.prdt,
            "AFHR_FLPR_YN": "N", "OFL_YN": "", "INQR_DVSN": "02", "UNPR_DVSN": "01",
            "FUND_STTL_ICLD_YN": "N", "FNCG_AMT_AUTO_RDPT_YN": "N", "PRCS_DVSN": "00",
            "CTX_AREA_FK100": "", "CTX_AREA_NK100": "",
        }
        holdings: list[dict] = []
        summary_raw: dict = {}
        tr_cont = ""
        fk = nk = ""
        for _page in range(10):
            params = dict(base_params)
            params["CTX_AREA_FK100"] = fk
            params["CTX_AREA_NK100"] = nk
            data, headers = self._request("GET", path, "TTTC8434R", params=params, tr_cont=tr_cont)
            for row in data.get("output1") or []:
                h = self._normalize_holding(row)
                if h["qty"] > 0 or h["ord_psbl_qty"] > 0:
                    holdings.append(h)
            out2 = data.get("output2") or []
            if out2 and isinstance(out2, list) and isinstance(out2[0], dict):
                summary_raw = out2[0]
            tr_cont = str(data.get("tr_cont") or headers.get("tr_cont") or "")
            fk = str(data.get("ctx_area_fk100") or "")
            nk = str(data.get("ctx_area_nk100") or "")
            if tr_cont not in ("F", "M") or not (fk or nk):
                break

        summary = {
            "masked_account": mask_account(self.account_raw),
            "cash": _to_int(summary_raw.get("dnca_tot_amt")),
            "d1": _to_int(summary_raw.get("nxdy_excc_amt")),
            "d2": _to_int(summary_raw.get("prvs_rcdl_excc_amt")),
            "tot_evlu": _to_int(summary_raw.get("tot_evlu_amt")),
            "nass": _to_int(summary_raw.get("nass_amt")),
            "pchs_smtl": _to_int(summary_raw.get("pchs_amt_smtl_amt")),
            "evlu_smtl": _to_int(summary_raw.get("evlu_amt_smtl_amt")),
            "evlu_pfls_smtl": _to_int(summary_raw.get("evlu_pfls_smtl_amt")),
            "thdt_buy_amt": _to_int(summary_raw.get("thdt_buy_amt")),
            "thdt_sll_amt": _to_int(summary_raw.get("thdt_sll_amt")),
        }
        return {"holdings": holdings, "summary": summary}

    @staticmethod
    def _normalize_holding(row: dict) -> dict:
        qty = _to_int(row.get("hldg_qty"))
        avg_price = _to_float(row.get("pchs_avg_pric"))
        cur_price = _to_int(row.get("prpr"))
        pnl_pct = _to_float(row.get("evlu_pfls_rt")) / 100.0
        if abs(pnl_pct) < 1e-12 and avg_price > 0 and cur_price > 0:
            pnl_pct = cur_price / avg_price - 1.0
        return {
            "code": str(row.get("pdno") or "").strip(),
            "name": str(row.get("prdt_name") or "").strip(),
            "qty": qty,
            "ord_psbl_qty": _to_int(row.get("ord_psbl_qty")),
            "avg_price": avg_price,
            "cur_price": cur_price,
            "evlu_amt": _to_int(row.get("evlu_amt")),
            "evlu_pfls_amt": _to_int(row.get("evlu_pfls_amt")),
            "pnl_pct": pnl_pct,
        }

    # ── 현재가: FHKST01010100 ────────────────
    def get_price(self, code: str) -> dict:
        path = "/uapi/domestic-stock/v1/quotations/inquire-price"
        params = {"FID_COND_MRKT_DIV_CODE": "J", "FID_INPUT_ISCD": code}
        data, _ = self._request("GET", path, "FHKST01010100", params=params)
        out = data.get("output") or {}
        return {
            "code": code,
            "price": _to_int(out.get("stck_prpr")),
            "prev_close": _to_int(out.get("stck_prdy_clpr")),
            "name": out.get("hts_kor_isnm") or "",
        }

    # ── 일봉 차트: FHKST03010100 ─────────────
    def get_daily_bars(self, code: str, start_ymd: str, end_ymd: str) -> list[dict]:
        path = "/uapi/domestic-stock/v1/quotations/inquire-daily-itemchartprice"
        cur_end = end_ymd
        rows: dict[str, dict] = {}
        for _page in range(10):
            params = {
                "FID_COND_MRKT_DIV_CODE": "J",
                "FID_INPUT_ISCD": code,
                "FID_INPUT_DATE_1": start_ymd,
                "FID_INPUT_DATE_2": cur_end,
                "FID_PERIOD_DIV_CODE": "D",
                "FID_ORG_ADJ_PRC": "0",
            }
            data, _ = self._request("GET", path, "FHKST03010100", params=params)
            output2 = data.get("output2") or []
            if not output2:
                break
            for r in output2:
                d = str(r.get("stck_bsop_date") or "")
                if not d or d < start_ymd:
                    continue
                rows[d] = {
                    "date": d,
                    "open": _to_int(r.get("stck_oprc")),
                    "high": _to_int(r.get("stck_hgpr")),
                    "low": _to_int(r.get("stck_lwpr")),
                    "close": _to_int(r.get("stck_clpr")),
                }
            if len(output2) < 100:
                break
            oldest = min(str(r.get("stck_bsop_date") or "99999999") for r in output2)
            try:
                next_end = datetime.strptime(oldest, "%Y%m%d") - timedelta(days=1)
            except ValueError:
                break
            if next_end.strftime("%Y%m%d") < start_ymd:
                break
            cur_end = next_end.strftime("%Y%m%d")
        return [rows[k] for k in sorted(rows)]

    # ── 주식일별주문체결조회 (당일 매수 카운트·진입일 확인용) ──
    def get_daily_orders(self, start_ymd: str, end_ymd: str,
                         sll_buy_dvsn_cd: str = "00", ccld_dvsn: str = "00") -> list[dict]:
        path = "/uapi/domestic-stock/v1/trading/inquire-daily-ccld"
        base_params = {
            "CANO": self.cano, "ACNT_PRDT_CD": self.prdt,
            "INQR_STRT_DT": start_ymd, "INQR_END_DT": end_ymd,
            "SLL_BUY_DVSN_CD": sll_buy_dvsn_cd, "PDNO": "",
            "CCLD_DVSN": ccld_dvsn, "INQR_DVSN": "00", "INQR_DVSN_3": "00",
            "ORD_GNO_BRNO": "", "ODNO": "", "INQR_DVSN_1": "",
            "CTX_AREA_FK100": "", "CTX_AREA_NK100": "",
            "EXCG_ID_DVSN_CD": "KRX",
        }
        last_err: KISApiError | None = None
        # 현행 공식 예제(3개월 이내)는 TTTC0081R, 구 샘플은 TTTC8001R → 앞의 것부터 시도
        for tr_id in ("TTTC0081R", "TTTC8001R"):
            try:
                out: list[dict] = []
                fk = nk = ""
                tr_cont = ""
                for _page in range(10):
                    params = dict(base_params)
                    params["CTX_AREA_FK100"] = fk
                    params["CTX_AREA_NK100"] = nk
                    data, headers = self._request("GET", path, tr_id, params=params, tr_cont=tr_cont)
                    for row in data.get("output1") or []:
                        out.append({
                            "ord_dt": str(row.get("ord_dt") or ""),
                            "ord_tmd": str(row.get("ord_tmd") or ""),
                            "odno": str(row.get("odno") or ""),
                            "code": str(row.get("pdno") or "").strip(),
                            "name": str(row.get("prdt_name") or "").strip(),
                            "side": str(row.get("sll_buy_dvsn_cd") or ""),  # 01 매도 / 02 매수
                            "ord_qty": _to_int(row.get("ord_qty")),
                            "ccld_qty": _to_int(row.get("tot_ccld_qty")),
                            "rmn_qty": _to_int(row.get("rmn_qty")),
                            "avg_price": _to_float(row.get("avg_prvs")),
                            "canceled": str(row.get("cncl_yn") or "").upper() == "Y",
                            "ord_dvsn_cd": str(row.get("ord_dvsn_cd") or ""),
                        })
                    tr_cont = str(data.get("tr_cont") or headers.get("tr_cont") or "")
                    fk = str(data.get("ctx_area_fk100") or "")
                    nk = str(data.get("ctx_area_nk100") or "")
                    if tr_cont not in ("F", "M") or not (fk or nk):
                        break
                return out
            except KISApiError as e:
                last_err = e
                continue
        assert last_err is not None
        raise last_err

    # ── 현금 주문: 매수 TTTC0802U / 매도 TTTC0801U (시장가 ORD_DVSN="01") ──
    def order_cash(self, code: str, qty: int, side: str, ord_dvsn: str = "01", price: int = 0) -> dict:
        if side not in ("buy", "sell"):
            raise ValueError("side 는 'buy' 또는 'sell' 이어야 합니다")
        tr_id = "TTTC0802U" if side == "buy" else "TTTC0801U"
        body = {
            "CANO": self.cano,
            "ACNT_PRDT_CD": self.prdt,
            "PDNO": str(code),
            "ORD_DVSN": str(ord_dvsn),               # 01: 시장가
            "ORD_QTY": str(int(qty)),
            "ORD_UNPR": "0" if str(ord_dvsn) == "01" else str(int(price)),
            "SLL_TYPE": "",
            "CNDT_PRIC": "",
            "EXCG_ID_DVSN_CD": "KRX",
        }
        data, _ = self._request("POST", "/uapi/domestic-stock/v1/trading/order-cash", tr_id, body=body)
        out = data.get("output") or {}
        return {
            "rt_cd": data.get("rt_cd"),
            "msg_cd": data.get("msg_cd") or "",
            "msg1": data.get("msg1") or "",
            "odno": out.get("ODNO") or data.get("ODNO") or "",
            "ord_tm": out.get("ORD_TM") or "",
            "org_no": out.get("KRX_FWDG_ORD_ORGNO") or "",
        }


# ──────────────────────────────────────────────
# Supabase 신호 / 텔레그램
# ──────────────────────────────────────────────
def fetch_day_signals(client, day: str) -> list[dict]:
    """Supabase signals 테이블에서 당일 국내(KOSPI/KOSDAQ) 신호 조회(중복 제거)."""
    rows: list[dict] = []
    start = 0
    page = 1000
    while True:
        res = (client.table("signals")
               .select("date,code,name,market,signal_type,signal_name")
               .eq("date", day).in_("market", MARKETS)
               .order("code")
               .range(start, start + page - 1).execute())
        data = res.data or []
        rows.extend(data)
        if len(data) < page:
            break
        start += page

    seen = set()
    out: list[dict] = []
    for r in rows:
        code = str(r.get("code") or "").strip()
        if len(code) != 6 or not code.isdigit():
            continue
        key = (r.get("date"), code, r.get("signal_type"))
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "date": r.get("date"),
            "code": code,
            "name": (r.get("name") or code).strip(),
            "market": r.get("market") or "",
            "signal_type": r.get("signal_type") or "",
            "signal_name": r.get("signal_name") or r.get("signal_type") or "",
        })
    return out


def get_telegram_chat_ids(supabase=None) -> list[str]:
    """TELEGRAM_CHAT_ID + Supabase telegram_subscribers(is_active) — paper_trader 와 동일."""
    ids: list[str] = []
    env_chat = str(os.environ.get("TELEGRAM_CHAT_ID") or "").strip()
    if env_chat:
        ids.append(env_chat)
    if supabase is not None:
        try:
            res = supabase.table("telegram_subscribers").select("chat_id").eq("is_active", True).execute()
            for r in res.data or []:
                cid = str(r.get("chat_id") or "").strip()
                if cid and cid not in ids:
                    ids.append(cid)
        except Exception as e:
            print(f"[텔레그램] 구독자 조회 오류(무시): {type(e).__name__}")
    return ids


def mask_chat(cid: str) -> str:
    cid = str(cid)
    return cid[:3] + "***" + cid[-2:] if len(cid) > 5 else "***"


def chunk_message(text: str, limit: int = 3900) -> list[str]:
    if len(text) <= limit:
        return [text]
    chunks: list[str] = []
    cur = ""
    for line in text.splitlines(keepends=True):
        while len(line) > limit:
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(line[:limit])
            line = line[limit:]
        if len(cur) + len(line) > limit:
            chunks.append(cur)
            cur = ""
        cur += line
    if cur:
        chunks.append(cur)
    return [c for c in chunks if c]


def send_telegram(text: str, *, token: str | None = None, chat_ids: list[str] | None = None,
                  poster=None) -> int:
    """텔레그램 HTML 발송. 반환: 성공 건수."""
    token = token if token is not None else os.environ.get("TELEGRAM_BOT_TOKEN", "")
    if not token:
        print("[텔레그램] TELEGRAM_BOT_TOKEN 미설정 — 발송 생략")
        return 0
    ids = [c for c in (chat_ids or []) if c]
    if not ids:
        print("[텔레그램] 발송 대상 없음(TELEGRAM_CHAT_ID·구독자 없음) — 발송 생략")
        return 0
    post = poster or requests.post
    chunks = chunk_message(html.escape(str(text)))
    ok = 0
    for cid in ids:
        for chunk in chunks:
            try:
                r = post(
                    f"https://api.telegram.org/bot{token}/sendMessage",
                    json={"chat_id": cid, "text": chunk, "parse_mode": "HTML"},
                    timeout=15,
                )
                if getattr(r, "status_code", 0) == 200:
                    ok += 1
                else:
                    print(f"  [텔레그램] 실패 {mask_chat(cid)} HTTP {getattr(r, 'status_code', '?')}")
            except Exception as e:
                print(f"  [텔레그램] 전송 예외 {mask_chat(cid)}: {type(e).__name__}")
            time.sleep(0.2)
    print(f"[텔레그램] 발송 완료 — 성공 {ok}건 (대상 {len(ids)}명, 메시지 {len(chunks)}건)")
    return ok


# ──────────────────────────────────────────────
# 매매 실행기
# ──────────────────────────────────────────────
def format_balance_lines(bal: dict, now: datetime) -> list[str]:
    s = bal["summary"]
    hs = bal["holdings"]
    lines = [
        f"계좌: {s.get('masked_account', '****')}",
        f"예수금: {won(s['cash'])} · D+1 정산: {won(s['d1'])}",
        f"D+2 주문가능금액(가수도정산): {won(s['d2'])}",
        f"총평가금액: {won(s['tot_evlu'])} · 순자산: {won(s['nass'])} · 평가손익: {won(s['evlu_pfls_smtl'])}",
        f"보유 종목: {len(hs)}개",
    ]
    for h in hs:
        lines.append(
            f"  · {h['name']}({h['code']}) {h['qty']:,}주 · 평균 {won(h['avg_price'])} · 현재 {won(h['cur_price'])} ({pct(h['pnl_pct'])})"
        )
    return lines


def order_result_text(res: dict) -> str:
    ok = str(res.get("rt_cd")) == "0"
    txt = f"{'접수 성공' if ok else '거부'} rt_cd={res.get('rt_cd')} msg_cd={res.get('msg_cd') or ''} msg1={res.get('msg1') or ''}"
    if res.get("odno"):
        txt += f" 주문번호={res['odno']}"
    return txt


class Trader:
    """check_balance / dry_run / live 실행기.

    api 는 KISClient 와 같은 메서드(get_balance, get_price, get_daily_orders,
    get_daily_bars, order_cash)를 가진 객체면 된다(테스트에서는 Fake).
    """

    def __init__(self, api, cfg: Config, *, signal_fetcher=None, notify_fn=None,
                 now_fn=None, sleep_fn=time.sleep):
        self.api = api
        self.cfg = cfg
        self.signal_fetcher = signal_fetcher
        self.notify_fn = notify_fn or (lambda text: None)
        self.now_fn = now_fn or (lambda: datetime.now(KST))
        self.sleep_fn = sleep_fn
        self._orders_permitted = False  # live 게이트를 통과했을 때만 True

    # ── 공통 ─────────────────────────────────
    def notify(self, text: str) -> None:
        try:
            self.notify_fn(text)
        except Exception as e:
            print(f"[알림] 발송 오류(무시): {type(e).__name__}")

    def _place_order(self, side: str, code: str, qty: int) -> dict:
        # 이중 안전장치: 기존 보유 보호 잠금 종목은 매도 주문 API 자체를 호출하지 않는다.
        if side == "sell" and self.cfg.is_sell_protected(code):
            raise PermissionError(
                f"매도 차단(기존 보유 보호): {code} — 보호 잠금 종목이므로 주문 API 미호출"
            )
        # 코드 레벨 최종 방어: live + LIVE_TRADING_ENABLED=="true" + 게이트 통과 때만 주문 API 호출
        if not self.cfg.live_trading_enabled or not self._orders_permitted:
            raise PermissionError("주문 차단: live 모드가 아니거나 LIVE_TRADING_ENABLED != 'true' (주문 API 미호출)")
        return self.api.order_cash(code, int(qty), side, ord_dvsn="01", price=0)

    def _load_orders(self, today: date, days: int = 40) -> list[dict]:
        start = (today - timedelta(days=days)).strftime("%Y%m%d")
        end = today.strftime("%Y%m%d")
        return self.api.get_daily_orders(start, end, "00", "00")

    @staticmethod
    def _today_buy_codes(orders: list[dict], today: date) -> set[str]:
        today_ymd = today.strftime("%Y%m%d")
        codes: set[str] = set()
        for o in orders or []:
            if o.get("canceled"):
                continue
            if str(o.get("ord_dt", ""))[:8] != today_ymd:
                continue
            if str(o.get("side", "")) != "02":  # 02: 매수
                continue
            if _to_int(o.get("ord_qty")) <= 0:
                continue
            if o.get("code"):
                codes.add(str(o["code"]))
        return codes

    @staticmethod
    def _entry_dates(orders: list[dict], today: date) -> dict[str, date]:
        """보유 종목별 가장 이른 매수 주문일(최근 조회 범위 안)."""
        today_ymd = today.strftime("%Y%m%d")
        out: dict[str, date] = {}
        for o in orders or []:
            if o.get("canceled") or str(o.get("side", "")) != "02":
                continue
            if _to_int(o.get("ord_qty")) <= 0:
                continue
            od = str(o.get("ord_dt", ""))[:8]
            if len(od) != 8 or od > today_ymd:
                continue
            try:
                d = datetime.strptime(od, "%Y%m%d").date()
            except ValueError:
                continue
            code = str(o.get("code") or "")
            if code and (code not in out or d < out[code]):
                out[code] = d
        return out

    def _position_context(self, holding: dict, today: date, orders: list[dict]) -> dict:
        """보유 종목의 진입일·보유 거래일수·고점가 계산."""
        code = holding["code"]
        entry_dates = self._entry_dates(orders, today)
        entry_date = entry_dates.get(code)
        hold_days = count_trading_days_after(entry_date, today) if entry_date else 0
        bars: list[dict] = []
        try:
            if entry_date:
                start_ymd = (entry_date - timedelta(days=5)).strftime("%Y%m%d")
            else:
                start_ymd = (today - timedelta(days=25)).strftime("%Y%m%d")
            bars = self.api.get_daily_bars(code, start_ymd, today.strftime("%Y%m%d"))
        except Exception as e:
            print(f"[KIS] {code} 일봉 조회 실패(고점 계산은 현재가·진입가 기준): {sanitize_error(e)}")
        peak = compute_peak(holding.get("avg_price", 0), holding.get("cur_price", 0), bars,
                            entry_date.strftime("%Y%m%d") if entry_date else None)
        return {"entry_date": entry_date, "hold_days": hold_days, "peak": peak}

    # ── check_balance ────────────────────────
    def run_check_balance(self) -> int:
        self._orders_permitted = False
        now = self.now_fn()
        bal = self.api.get_balance()
        lines = [f"📊 [KIS 잔고조회] {now:%Y-%m-%d %H:%M:%S} KST"]
        lines.append("(조회: TTTC8434R · 주문 API 미호출)")
        lines += format_balance_lines(bal, now)
        text = "\n".join(lines)
        print(text)
        self.notify(text)
        return 0

    # ── dry_run ──────────────────────────────
    def run_dry_run(self) -> int:
        self._orders_permitted = False
        now = self.now_fn()
        today = now.date()
        lines = [
            f"🧪 [KIS 실전매매 DRY RUN] {now:%Y-%m-%d %H:%M} KST",
            "모드: dry_run — 주문 API 미호출(계산만)",
            "",
            "■ 잔고",
        ]
        bal = self.api.get_balance()
        lines += format_balance_lines(bal, now)

        is_open, day_reason = is_krx_trading_day(today)
        lines += [
            "",
            "■ 개장일 체크",
            f"{today.isoformat()}: {'개장일' if is_open else '휴장 — ' + day_reason} · 주문가능시간(09:00~15:20 KST) 안: {'예' if in_live_order_window(now) else '아니오'}",
        ]

        # 당일 주문 내역(조회 실패는 0건으로 가정 — 주문은 없음)
        orders: list[dict] = []
        orders_err = None
        try:
            orders = self._load_orders(today)
        except Exception as e:
            orders_err = sanitize_error(e)
        buys_today = self._today_buy_codes(orders, today)
        lines += ["", "■ 당일 매수 내역"]
        if orders_err:
            lines.append(f"⚠️ 조회 실패(0건으로 가정): {orders_err}")
        lines.append(f"당일 매수 {len(buys_today)}종목" + (f" ({', '.join(sorted(buys_today))})" if buys_today else ""))

        # 청산 예정
        lines += ["", "■ 청산 예정 (보유 종목)"]
        exit_any = False
        protected_any = False
        for h in bal["holdings"]:
            if self.cfg.is_sell_protected(h["code"]):
                protected_any = True
                lines.append(
                    f"  · 제외(기존 보유 보호) {h['name']}({h['code']}) {h['qty']:,}주 — 평균 {won(h['avg_price'])} 현재 {won(h['cur_price'])} ({pct(h['pnl_pct'])}) · 손절·익절·트레일링·시간청산 모두 건너뜀"
                )
                continue
            ctx = self._position_context(h, today, orders)
            ex = evaluate_exit(h["avg_price"], h["cur_price"], ctx["peak"], ctx["hold_days"], self.cfg)
            if ex:
                exit_any = True
                qty = h["ord_psbl_qty"] if h["ord_psbl_qty"] > 0 else h["qty"]
                lines.append(
                    f"  · 매도 예정 {h['name']}({h['code']}) {qty}주 — {ex['reason']} · 평균 {won(h['avg_price'])} 현재 {won(h['cur_price'])} ({pct(h['pnl_pct'])}) · 고점 {won(ctx['peak'])} · 보유 {ctx['hold_days']}거래일"
                )
        if not exit_any and not protected_any:
            lines.append("  없음")

        # 매수 후보
        day = self.cfg.signal_date or today.isoformat()
        day_rows = self.signal_fetcher(day) if self.signal_fetcher else []
        analysis = build_candidates(day_rows, self.cfg)
        held_codes = {h["code"] for h in bal["holdings"]}
        tradable, skipped = split_candidates(analysis["candidates"], held_codes, buys_today)
        slots = max(0, self.cfg.max_daily_buys - len(buys_today))
        lines += [
            "",
            f"■ 당일 신호 ({day})",
            f"신호 {analysis['total_rows']}건 / {analysis['distinct_codes']}종목 · {self.cfg.min_signals}건↑ 후보 {analysis['above_threshold']}종목 (ETF 제외 {analysis['etf_excluded']}, 최대 매수 {self.cfg.max_daily_buys}종목·남은 슬롯 {slots})",
            "",
            f"■ 매수 예정 (종목당 {self.cfg.order_amount_krw:,}원 · 주당 최대 {self.cfg.max_price_per_share:,}원)",
        ]
        remaining_cash = bal["summary"]["d2"]
        plans: list[str] = []
        skips: list[str] = []
        for c, why in skipped[:8]:
            skips.append(f"  · 제외 {c['name']}({c['code']}) — {why} (신호 {c['signal_count']}건)")
        for cand in tradable[:15]:
            if slots <= 0:
                skips.append(f"  · 제외 {cand['name']}({cand['code']}) — 일일 최대 매수 {self.cfg.max_daily_buys}종목 초과 (신호 {cand['signal_count']}건)")
                continue
            try:
                price = self.api.get_price(cand["code"])["price"]
            except Exception as e:
                skips.append(f"  · 스킵 {cand['name']}({cand['code']}) — 현재가 조회 실패: {sanitize_error(e)}")
                continue
            d = plan_buy(cand, price, self.cfg, remaining_cash)
            if d["action"] != "buy":
                skips.append(f"  · 스킵 {cand['name']}({cand['code']}) — {d['reason']} (신호 {cand['signal_count']}건, 현재가 {won(price)})")
                continue
            slots -= 1
            remaining_cash -= d["amount"]
            plans.append(
                f"  {len(plans) + 1}. 매수 예정 {cand['name']}({cand['code']}) — 신호 {cand['signal_count']}건 · 현재가 {won(price)} → {d['qty']}주 / 약 {won(d['amount'])}"
            )
        lines += plans if plans else ["  없음"]
        if skips:
            lines += ["", "■ 제외/스킵"] + skips[:15]
        lines += ["", "※ dry_run 은 어떤 주문 API 도 호출하지 않았습니다."]

        text = "\n".join(lines)
        print(text)
        self.notify(text)
        return 0

    # ── live ─────────────────────────────────
    def run_live(self) -> int:
        self._orders_permitted = False
        now = self.now_fn()
        today = now.date()

        # 1) LIVE_TRADING_ENABLED 가드 (가장 먼저)
        if not self.cfg.live_trading_enabled:
            msg = "🛑 [KIS 실전매매] 차단 — LIVE_TRADING_ENABLED 리포지토리 변수가 'true'가 아니라서 주문 API를 호출하지 않았습니다. (주문 0건)"
            print(msg)
            self.notify(msg)
            return 0

        # 2) KRX 개장일 체크 (주말·공휴일·12/31 스킵)
        is_open, reason = is_krx_trading_day(today)
        if not is_open:
            msg = f"⏸ [KIS 실전매매] {today.isoformat()} 휴장({reason}) — 주문 없음"
            print(msg)
            self.notify(msg)
            return 0

        # 3) 정규장 주문 시간 체크
        if not in_live_order_window(now):
            msg = f"⏸ [KIS 실전매매] 정규장 주문시간(09:00~15:20 KST) 밖({now:%H:%M}) — 주문 없음"
            print(msg)
            self.notify(msg)
            return 0

        lines = [f"🤖 [KIS 실전매매] {now:%Y-%m-%d %H:%M} KST"]
        self._orders_permitted = True
        try:
            bal = self.api.get_balance()
            holdings = bal["holdings"]
            lines.append("")
            lines.append("■ 잔고")
            lines += format_balance_lines(bal, now)

            # 주문 내역(최근 40일) — 당일 매수 카운트·중복 방지·보유 진입일
            orders: list[dict] | None = None
            orders_err = None
            try:
                orders = self._load_orders(today)
            except Exception as e:
                orders_err = sanitize_error(e)
            buys_today = self._today_buy_codes(orders, today) if orders is not None else set()

            # ── 1) 청산 (손절·익절·트레일링·시간청산) ──
            lines += ["", "■ 청산"]
            did_sell = False
            protected_any = False
            for h in holdings:
                if self.cfg.is_sell_protected(h["code"]):
                    protected_any = True
                    lines.append(
                        f"  · 제외(기존 보유 보호) {h['name']}({h['code']}) {h['qty']:,}주 — 손절·익절·트레일링·시간청산 모두 건너뜀 · 매도 주문 없음"
                    )
                    continue
                if not h.get("avg_price"):
                    continue
                ctx = self._position_context(h, today, orders or [])
                ex = evaluate_exit(h["avg_price"], h["cur_price"], ctx["peak"], ctx["hold_days"], self.cfg)
                if not ex:
                    continue
                qty = h["ord_psbl_qty"] if h["ord_psbl_qty"] > 0 else h["qty"]
                if qty <= 0:
                    lines.append(f"  · {h['name']}({h['code']}): {ex['reason']} → 매도가능수량 0, 스킵")
                    continue
                try:
                    res = self._place_order("sell", h["code"], qty)
                    line = f"  · 매도주문 {h['name']}({h['code']}) {qty}주 시장가 — {ex['reason']} → {order_result_text(res)}"
                except Exception as e:
                    line = f"  · ❌ 매도 실패 {h['name']}({h['code']}) {qty}주 — {ex['reason']} → {sanitize_error(e)}"
                lines.append(line)
                self.notify("🤖 [KIS 실전매매] " + line.strip())
                did_sell = True
                self.sleep_fn(0.5)
            if not did_sell and not protected_any:
                lines.append("  없음")
            elif not did_sell:
                lines.append("  · 매도 주문 없음")

            # ── 2) 신규 매수 ──
            lines += ["", "■ 신규 매수"]
            if orders is None:
                lines.append(f"  ⚠️ 당일 매수 내역을 확인할 수 없어 신규 매수 중단(실패-안전): {orders_err}")
            else:
                slots = max(0, self.cfg.max_daily_buys - len(buys_today))
                if slots <= 0:
                    lines.append(f"  일일 최대 매수 {self.cfg.max_daily_buys}종목 도달 — 신규 매수 없음")
                else:
                    day = self.cfg.signal_date or today.isoformat()
                    day_rows = self.signal_fetcher(day) if self.signal_fetcher else []
                    analysis = build_candidates(day_rows, self.cfg)
                    tradable, skipped = split_candidates(analysis["candidates"], {h["code"] for h in holdings}, buys_today)
                    lines.append(
                        f"  당일 신호({day}): {analysis['total_rows']}건 / {analysis['distinct_codes']}종목 · {self.cfg.min_signals}건↑ 후보 {len(analysis['candidates'])}종목(ETF 제외 {analysis['etf_excluded']})"
                    )
                    lines.append(f"  당일 매수 {len(buys_today)}종목 · 남은 슬롯 {slots} · 주문가능금액 {won(bal['summary']['d2'])}")
                    for c, why in skipped[:5]:
                        lines.append(f"  · 제외 {c['name']}({c['code']}) — {why} (신호 {c['signal_count']}건)")
                    remaining_cash = bal["summary"]["d2"]
                    placed = 0
                    for cand in tradable:
                        if slots <= 0:
                            break
                        try:
                            price = self.api.get_price(cand["code"])["price"]
                        except Exception as e:
                            lines.append(f"  · 스킵 {cand['name']}({cand['code']}) — 현재가 조회 실패: {sanitize_error(e)}")
                            continue
                        d = plan_buy(cand, price, self.cfg, remaining_cash)
                        if d["action"] != "buy":
                            lines.append(f"  · 스킵 {cand['name']}({cand['code']}) — {d['reason']} (현재가 {won(price)})")
                            continue
                        try:
                            res = self._place_order("buy", cand["code"], d["qty"])
                            line = (
                                f"  · 매수주문 {cand['name']}({cand['code']}) {d['qty']}주 시장가"
                                f" (약 {won(d['amount'])}, 현재가 {won(price)}, 신호 {cand['signal_count']}건) → {order_result_text(res)}"
                            )
                            lines.append(line)
                            self.notify("🤖 [KIS 실전매매] " + line.strip())
                            slots -= 1
                            placed += 1
                            remaining_cash -= d["amount"]
                        except Exception as e:
                            line = f"  · ❌ 매수 실패 {cand['name']}({cand['code']}) {d['qty']}주 — {sanitize_error(e)}"
                            lines.append(line)
                            self.notify("🤖 [KIS 실전매매] " + line.strip())
                        self.sleep_fn(0.5)
                    if placed == 0:
                        lines.append("  주문 없음")

            lines += ["", "※ LIVE_TRADING_ENABLED=true · 주문 결과는 위 내역 기준입니다."]
            text = "\n".join(lines)
            print(text)
            self.notify(text)
            return 0
        finally:
            self._orders_permitted = False


# ──────────────────────────────────────────────
# 환경 로딩 / 진입점
# ──────────────────────────────────────────────
def load_env_file(path: Path | None = None) -> None:
    """로컬 .env 가 있으면 읽어 환경변수로 올린다(이미 있는 값은 덮지 않음, 값은 출력 안 함)."""
    p = Path(path) if path else Path(os.environ.get("KIS_ENV_FILE") or (BASE_DIR / ".env"))
    if not p.exists():
        return
    try:
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
    except OSError:
        pass


def _try_supabase():
    url = os.environ.get("SUPABASE_URL")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        return None
    from supabase import create_client  # 지연 import (check_balance 단독 실행 시 불필요)
    return create_client(url, key)


def build_notifier(no_telegram: bool):
    if no_telegram:
        return lambda text: None
    state: dict = {}

    def _notify(text: str) -> None:
        token = os.environ.get("TELEGRAM_BOT_TOKEN", "")
        if not token:
            print("[텔레그램] TELEGRAM_BOT_TOKEN 미설정 — 발송 생략")
            return
        if "chat_ids" not in state:
            try:
                sb = _try_supabase()
            except Exception as e:
                print(f"[텔레그램] Supabase 클라이언트 생성 실패(무시): {type(e).__name__}")
                sb = None
            state["chat_ids"] = get_telegram_chat_ids(sb)
        send_telegram(text, token=token, chat_ids=state["chat_ids"])

    return _notify


def _missing_kis_env() -> list[str]:
    return [n for n in ("KIS_APP_KEY", "KIS_APP_SECRET", "KIS_ACCOUNT_NO") if not str(os.environ.get(n) or "").strip()]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="KIS 실전 소액 자동매매 실행기")
    ap.add_argument("--mode", choices=["check_balance", "dry_run", "live"],
                    default=(os.environ.get("MODE") or os.environ.get("RUN_MODE") or "check_balance"),
                    help="실행 모드 (기본: check_balance)")
    ap.add_argument("--date", default=None, help="신호 기준일 override (YYYY-MM-DD, 기본: 오늘 KST)")
    ap.add_argument("--no-telegram", action="store_true", help="텔레그램 발송 생략(로컬 테스트용)")
    args = ap.parse_args(argv)

    load_env_file()
    cfg = Config.from_env()
    if args.date:
        cfg.signal_date = args.date
    mode = args.mode
    notify = build_notifier(args.no_telegram)
    now_fn = lambda: datetime.now(KST)

    print(f"[시작] mode={mode} · LIVE_TRADING_ENABLED={'true' if cfg.live_trading_enabled else 'false(주문 차단)'} · "
          f"종목당 {cfg.order_amount_krw:,}원 · 하루 {cfg.max_daily_buys}종목 · 신호 {cfg.min_signals}건↑ · ETF제외={cfg.exclude_etf} · "
          f"매도제외(기존 보유 보호)={','.join(cfg.exclude_sell_codes) or '없음'}")

    # live 인데 플래그가 꺼져 있으면 KIS 호출조차 하지 않고 차단
    if mode == "live" and not cfg.live_trading_enabled:
        msg = "🛑 [KIS 실전매매] 차단 — LIVE_TRADING_ENABLED 리포지토리 변수가 'true'가 아니라서 주문 API를 호출하지 않았습니다. (주문 0건)"
        print(msg)
        notify(msg)
        return 0

    try:
        missing = _missing_kis_env()
        if missing:
            raise RuntimeError(f"필수 KIS 환경변수/시크릿 누락: {', '.join(missing)} (값은 출력하지 않음)")
        api = KISClient(
            os.environ["KIS_APP_KEY"], os.environ["KIS_APP_SECRET"], os.environ["KIS_ACCOUNT_NO"],
            base_url=KIS_BASE_URL, token_cache_path=DEFAULT_TOKEN_CACHE, now_fn=now_fn,
        )
        signal_fetcher = None
        if mode in ("dry_run", "live"):
            sb = _try_supabase()
            if sb is None:
                raise RuntimeError("Supabase 환경변수 누락: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY")
            signal_fetcher = lambda day: fetch_day_signals(sb, day)
        trader = Trader(api, cfg, signal_fetcher=signal_fetcher, notify_fn=notify, now_fn=now_fn)
        if mode == "check_balance":
            return trader.run_check_balance()
        if mode == "dry_run":
            return trader.run_dry_run()
        return trader.run_live()
    except KISApiError as e:
        msg = f"❌ [KIS {mode}] 오류 — {e.detail()}"
        print(sanitize(msg))
        notify(msg)
        return 1
    except Exception as e:
        msg = f"❌ [KIS {mode}] 오류 — {type(e).__name__}: {e}"
        print(sanitize(msg))
        notify(msg)
        return 1


if __name__ == "__main__":
    sys.exit(main())
