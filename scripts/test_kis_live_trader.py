#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
scripts/kis_live_trader.py 단위 테스트 (모의 데이터만 사용, 네트워크·실주문 없음)

실행:
  python3 -m unittest discover -s scripts -p "test_kis_live_trader.py" -v
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kis_live_trader as kt  # noqa: E402

KST = kt.KST
SIGNAL_DATE = "2026-12-30"


def kst(y, m, d, hh=10, mm=15):
    return datetime(y, m, d, hh, mm, tzinfo=KST)


def default_summary(**over):
    s = {
        "masked_account": "11******01",
        "cash": 5_000_000, "d1": 5_000_000, "d2": 5_000_000,
        "tot_evlu": 5_000_000, "nass": 5_000_000,
        "pchs_smtl": 0, "evlu_smtl": 0, "evlu_pfls_smtl": 0,
        "thdt_buy_amt": 0, "thdt_sll_amt": 0,
    }
    s.update(over)
    return s


def make_rows(spec, day=SIGNAL_DATE, market="KOSPI"):
    """spec: [(code, name, signal_count), ...]"""
    rows = []
    for code, name, n in spec:
        for i in range(n):
            rows.append({
                "date": day, "code": code, "name": name, "market": market,
                "signal_type": f"SIG{i}", "signal_name": f"신호{i}",
            })
    return rows


class FakeApi:
    def __init__(self, balance=None, prices=None, orders=None, bars=None,
                 orders_error=None, bars_error=None, price_error_codes=None,
                 order_error=None):
        self.balance = balance or {"holdings": [], "summary": default_summary()}
        self.prices = prices or {}
        self.orders = orders or []
        self.bars = bars or {}
        self.orders_error = orders_error
        self.bars_error = bars_error
        self.price_error_codes = set(price_error_codes or [])
        self.order_error = order_error
        self.order_calls = []
        self.price_calls = []

    def get_balance(self):
        return self.balance

    def get_price(self, code):
        self.price_calls.append(code)
        if code in self.price_error_codes:
            raise kt.KISApiError(f"KIS 오류: [{code}] 가격 조회 실패", msg_cd="EGW00201", msg1="초당 거래건수 초과")
        return {"code": code, "price": self.prices.get(code, 0)}

    def get_daily_orders(self, start_ymd, end_ymd, sll_buy_dvsn_cd="00", ccld_dvsn="00"):
        if self.orders_error:
            raise self.orders_error
        return list(self.orders)

    def get_daily_bars(self, code, start_ymd, end_ymd):
        if self.bars_error:
            raise self.bars_error
        return list(self.bars.get(code, []))

    def order_cash(self, code, qty, side, ord_dvsn="01", price=0):
        if self.order_error:
            raise self.order_error
        call = {"code": code, "qty": qty, "side": side, "ord_dvsn": ord_dvsn, "price": price}
        self.order_calls.append(call)
        return {"rt_cd": "0", "msg_cd": "APBK0013", "msg1": "주문 전송 완료 되었습니다.",
                "odno": f"0000{len(self.order_calls)}"}


class FakeResponse:
    def __init__(self, status_code=200, body=None, headers=None):
        self.status_code = status_code
        self._body = body if body is not None else {}
        self.headers = headers or {}

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


class FakeSession:
    def __init__(self, post_responses=None, request_responses=None):
        self.post_responses = list(post_responses or [])
        self.request_responses = list(request_responses or [])
        self.post_calls = []
        self.request_calls = []

    def post(self, url, **kwargs):
        self.post_calls.append({"url": url, **kwargs})
        if not self.post_responses:
            raise AssertionError("예상치 못한 POST 호출")
        return self.post_responses.pop(0)

    def request(self, method, url, **kwargs):
        self.request_calls.append({"method": method, "url": url, **kwargs})
        if not self.request_responses:
            raise AssertionError("예상치 못한 요청 호출")
        return self.request_responses.pop(0)


class TestParsingAndConfig(unittest.TestCase):
    def test_parse_account_no(self):
        self.assertEqual(kt.parse_account_no("1234567801"), ("12345678", "01"))
        self.assertEqual(kt.parse_account_no("12345678-01"), ("12345678", "01"))
        self.assertEqual(kt.parse_account_no("12345678"), ("12345678", "01"))
        self.assertEqual(kt.parse_account_no(" 12345678-29 "), ("12345678", "29"))
        for bad in ("", "123", "abcd123456", "1234567-01"):
            with self.assertRaises(ValueError):
                kt.parse_account_no(bad)

    def test_mask_and_sanitize(self):
        self.assertNotIn("12345678", kt.mask_account("1234567801"))
        with mock.patch.dict(os.environ, {
            "KIS_APP_KEY": "APPKEY-SECRET-VALUE",
            "KIS_APP_SECRET": "APPSECRET-SECRET-VALUE",
            "KIS_ACCOUNT_NO": "1234567801",
            "TELEGRAM_BOT_TOKEN": "123456:AAFakeTokenValue",
        }):
            raw = "key=APPKEY-SECRET-VALUE sec=APPSECRET-SECRET-VALUE acct=1234567801 tok=123456:AAFakeTokenValue Authorization: Bearer abc.def.ghi"
            out = kt.sanitize(raw)
            for secret in ("APPKEY-SECRET-VALUE", "APPSECRET-SECRET-VALUE", "1234567801", "123456:AAFakeTokenValue", "abc.def.ghi"):
                self.assertNotIn(secret, out)
            self.assertEqual(kt.mask_token("abcdefghijklmnop"), "abcd…op")

    def test_config_defaults_and_live_flag(self):
        cfg = kt.Config.from_env({})
        self.assertEqual(cfg.order_amount_krw, 200_000)
        self.assertEqual(cfg.max_price_per_share, 300_000)
        self.assertEqual(cfg.max_daily_buys, 5)
        self.assertEqual(cfg.min_signals, 5)
        self.assertAlmostEqual(cfg.stop_loss, -0.08)
        self.assertAlmostEqual(cfg.take_profit, 0.15)
        self.assertAlmostEqual(cfg.trail_from_peak, -0.05)
        self.assertEqual(cfg.max_hold_days, 10)
        self.assertTrue(cfg.exclude_etf)
        self.assertFalse(cfg.live_trading_enabled)

        self.assertTrue(kt.Config.from_env({"LIVE_TRADING_ENABLED": "true"}).live_trading_enabled)
        for other in ("TRUE", "1", "yes", "on", "false", "", "true1"):
            self.assertFalse(kt.Config.from_env({"LIVE_TRADING_ENABLED": other}).live_trading_enabled, other)

        cfg2 = kt.Config.from_env({"ORDER_AMOUNT_KRW": "150000", "MAX_DAILY_BUYS": "3", "MIN_SIGNALS": "4", "EXCLUDE_ETF": "false"})
        self.assertEqual((cfg2.order_amount_krw, cfg2.max_daily_buys, cfg2.min_signals), (150_000, 3, 4))
        self.assertFalse(cfg2.exclude_etf)

    def test_config_exclude_sell_codes(self):
        # 기본값: 기존 보유 2종목(리센스메디컬, 마이크로투나노) 매도 보호
        cfg = kt.Config.from_env({})
        self.assertEqual(cfg.exclude_sell_codes, ("394420", "424980"))
        self.assertTrue(cfg.is_sell_protected("394420"))
        self.assertTrue(cfg.is_sell_protected("424980"))
        self.assertFalse(cfg.is_sell_protected("005930"))
        self.assertEqual(kt.Config().exclude_sell_codes, ("394420", "424980"))
        # 빈 값이면 기본 보호값 유지(보호가 꺼지지 않음)
        self.assertEqual(kt.Config.from_env({"EXCLUDE_SELL_CODES": "  "}).exclude_sell_codes, ("394420", "424980"))
        # 환경변수 override: 공백·중복 정리
        cfg2 = kt.Config.from_env({"EXCLUDE_SELL_CODES": " 005930 , 394420,005930 "})
        self.assertEqual(cfg2.exclude_sell_codes, ("005930", "394420"))
        self.assertTrue(cfg2.is_sell_protected("394420"))
        self.assertFalse(cfg2.is_sell_protected("424980"))


# 기존 보유 2종목 (2026-12-30 check_balance 실측: 리센스메디컬 -62.95%, 마이크로투나노 -68.88%)
PROTECTED_HOLDINGS = [
    {
        "code": "394420", "name": "리센스메디컬", "qty": 1, "ord_psbl_qty": 1,
        "avg_price": 11_000.0, "cur_price": 4_075, "evlu_amt": 4_075,
        "evlu_pfls_amt": -6_925, "pnl_pct": -0.6295,
    },
    {
        "code": "424980", "name": "마이크로투나노", "qty": 3, "ord_psbl_qty": 3,
        "avg_price": 20_250.0, "cur_price": 6_300, "evlu_amt": 18_900,
        "evlu_pfls_amt": -41_850, "pnl_pct": -0.6888,
    },
]

class TestCalendar(unittest.TestCase):
    def test_krx_trading_day(self):
        self.assertEqual(kt.is_krx_trading_day(date(2026, 12, 30))[0], True)   # 수요일 개장일
        self.assertEqual(kt.is_krx_trading_day(date(2026, 12, 31))[0], False)  # 12/31 스킵
        self.assertEqual(kt.is_krx_trading_day(date(2026, 12, 25))[0], False)  # 성탄절
        self.assertEqual(kt.is_krx_trading_day(date(2027, 1, 1))[0], False)    # 신정
        self.assertEqual(kt.is_krx_trading_day(date(2027, 1, 2))[0], False)    # 토요일
        self.assertEqual(kt.is_krx_trading_day(date(2027, 1, 4))[0], True)     # 월요일

    def test_count_trading_days_after(self):
        # 2026-12-24(목) 매수 → 12/25 휴장 → 12/28(1) 12/29(2) 12/30(3)
        self.assertEqual(kt.count_trading_days_after(date(2026, 12, 24), date(2026, 12, 30)), 3)
        self.assertEqual(kt.count_trading_days_after(date(2026, 12, 30), date(2026, 12, 30)), 0)

    def test_order_window(self):
        self.assertTrue(kt.in_live_order_window(kst(2026, 12, 30, 9, 0)))
        self.assertTrue(kt.in_live_order_window(kst(2026, 12, 30, 14, 55)))
        self.assertFalse(kt.in_live_order_window(kst(2026, 12, 30, 8, 59)))
        self.assertFalse(kt.in_live_order_window(kst(2026, 12, 30, 15, 21)))


class TestSignalLogic(unittest.TestCase):
    def test_is_etf(self):
        for name in ("KODEX 200", "TIGER 미국S&P500배당귀족", "RISE K엔터&여행레저", "ACE 고배당", "SOL 조선TOP3플러스", "1Q 2차전지", "삼성레버리지ETF"):
            self.assertTrue(kt.is_etf(name), name)
        for name in ("삼성전자", "롯데칠성", "넥센우", "WISCOM", "대한제강", "CJ제일제당"):
            self.assertFalse(kt.is_etf(name), name)

    def test_build_candidates_sort_threshold_and_etf(self):
        cfg = kt.Config()
        rows = make_rows([
            ("111111", "알파", 5), ("222222", "베타", 7), ("333333", "감마", 4),
            ("444444", "KODEX 200", 9), ("000000", "동률가나", 5), ("555555", "RISE 테스트", 6),
        ])
        a = kt.build_candidates(rows, cfg)
        self.assertEqual(a["distinct_codes"], 6)
        self.assertEqual(a["above_threshold"], 5)   # 4건짜리 감마 제외
        self.assertEqual(a["etf_excluded"], 2)
        self.assertEqual([c["code"] for c in a["candidates"]], ["222222", "000000", "111111"])
        self.assertEqual(a["candidates"][0]["signal_count"], 7)
        # ETF 포함 옵션
        cfg_inc = kt.Config(exclude_etf=False)
        a2 = kt.build_candidates(rows, cfg_inc)
        self.assertEqual(a2["etf_excluded"], 0)
        self.assertEqual([c["code"] for c in a2["candidates"]], ["444444", "222222", "555555", "000000", "111111"])

    def test_split_candidates(self):
        cands = [{"code": "1"}, {"code": "2"}, {"code": "3"}]
        tradable, skipped = kt.split_candidates(cands, held_codes={"1"}, bought_today={"2"})
        self.assertEqual([c["code"] for c in tradable], ["3"])
        reasons = {c["code"]: why for c, why in skipped}
        self.assertEqual(reasons, {"1": "이미 보유 중", "2": "당일 이미 매수"})

    def test_plan_buy(self):
        cfg = kt.Config()
        self.assertEqual(kt.compute_buy_qty(50_000, 200_000), 4)
        self.assertEqual(kt.compute_buy_qty(70_000, 200_000), 2)
        self.assertEqual(kt.compute_buy_qty(0, 200_000), 0)

        d = kt.plan_buy({}, 50_000, cfg, 1_000_000)
        self.assertEqual((d["action"], d["qty"], d["amount"]), ("buy", 4, 200_000))

        d = kt.plan_buy({}, 300_001, cfg, 1_000_000)
        self.assertEqual(d["action"], "skip")
        self.assertIn("최대", d["reason"])

        d = kt.plan_buy({}, 250_000, cfg, 1_000_000)
        self.assertEqual(d["action"], "skip")
        self.assertIn("주문금액", d["reason"])

        d = kt.plan_buy({}, 100_000, cfg, 150_000)  # 2주=200,000 > 150,000
        self.assertEqual(d["action"], "skip")
        self.assertIn("부족", d["reason"])

        d = kt.plan_buy({}, None, cfg, 1_000_000)
        self.assertEqual(d["action"], "skip")
        d = kt.plan_buy({}, 0, cfg, 1_000_000)
        self.assertEqual(d["action"], "skip")

    def test_evaluate_exit_rules(self):
        cfg = kt.Config()
        # 손절: 정확히 -8% 포함
        self.assertEqual(kt.evaluate_exit(10_000, 9_200, 10_000, 0, cfg)["reason_code"], "stop")
        self.assertEqual(kt.evaluate_exit(10_000, 9_190, 10_000, 0, cfg)["reason_code"], "stop")
        self.assertIsNone(kt.evaluate_exit(10_000, 9_210, 10_000, 0, cfg))
        # 익절: 정확히 +15% 포함
        self.assertEqual(kt.evaluate_exit(10_000, 11_500, 11_500, 0, cfg)["reason_code"], "tp")
        self.assertIsNone(kt.evaluate_exit(10_000, 11_490, 11_490, 0, cfg))
        # 트레일링: 고점 12,000 → 11,400 이하에서 청산 (수익 상태)
        self.assertEqual(kt.evaluate_exit(10_000, 11_400, 12_000, 0, cfg)["reason_code"], "trail")
        self.assertIsNone(kt.evaluate_exit(10_000, 11_410, 12_000, 0, cfg))
        # 고점이 매수가 대비 +5.26% 미만이면 트레일링 미발동
        self.assertIsNone(kt.evaluate_exit(10_000, 10_400, 10_500, 0, cfg))
        # 시간청산 10거래일
        self.assertEqual(kt.evaluate_exit(10_000, 10_100, 10_100, 10, cfg)["reason_code"], "time")
        self.assertIsNone(kt.evaluate_exit(10_000, 10_100, 10_100, 9, cfg))
        # 비정상 입력
        self.assertIsNone(kt.evaluate_exit(0, 10_000, 10_000, 0, cfg))

    def test_compute_peak(self):
        bars = [
            {"date": "20261224", "high": 11_000},
            {"date": "20261226", "high": 12_500},
            {"date": "20261229", "high": 12_000},
            {"date": "20261230", "high": 10_500},
        ]
        self.assertEqual(kt.compute_peak(10_000, 10_200, bars, "20261226"), 12_500)
        self.assertEqual(kt.compute_peak(10_000, 10_200, bars, "20261230"), 10_500)
        self.assertEqual(kt.compute_peak(10_000, 13_000, bars, "20261230"), 13_000)
        self.assertEqual(kt.compute_peak(10_000, 10_200, [], None), 10_200)


class TestTraderDryRun(unittest.TestCase):
    def _trader(self, api, cfg=None, rows=None, now=None, notes=None):
        cfg = cfg or kt.Config()
        notes = notes if notes is not None else []
        trader = kt.Trader(
            api, cfg,
            signal_fetcher=lambda day: rows or [],
            notify_fn=notes.append,
            now_fn=lambda: now or kst(2026, 12, 30),
            sleep_fn=lambda s: None,
        )
        return trader, notes

    def test_dry_run_never_calls_order_api(self):
        rows = make_rows([("111111", "알파", 7), ("222222", "베타", 6), ("333333", "감마", 5)])
        api = FakeApi(prices={"111111": 10_000, "222222": 40_000, "333333": 100_000})
        trader, notes = self._trader(api, rows=rows)
        rc = trader.run_dry_run()
        self.assertEqual(rc, 0)
        self.assertEqual(api.order_calls, [])
        self.assertFalse(trader._orders_permitted)
        text = "\n".join(notes)
        self.assertIn("DRY RUN", text)
        self.assertIn("주문 API 미호출", text)
        self.assertIn("매수 예정", text)
        self.assertIn("111111", text)
        self.assertIn("20주", text)   # 200,000 / 10,000 = 20주
        self.assertIn("알파", text)
        self.assertEqual(len(api.price_calls), 3)

    def test_dry_run_shows_skip_reasons_and_exit_plan(self):
        holdings = [{
            "code": "999999", "name": "보유주", "qty": 10, "ord_psbl_qty": 10,
            "avg_price": 10_000, "cur_price": 9_100, "evlu_amt": 91_000,
            "evlu_pfls_amt": -9_000, "pnl_pct": -0.09,
        }]
        api = FakeApi(balance={"holdings": holdings, "summary": default_summary()},
                      prices={"111111": 350_000, "222222": 40_000})
        rows = make_rows([("111111", "고가주", 6), ("222222", "베타", 5)])
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_dry_run(), 0)
        self.assertEqual(api.order_calls, [])
        text = "\n".join(notes)
        self.assertIn("매도 예정", text)
        self.assertIn("손절(-8%)", text)
        self.assertIn("최대 300,000원", text)
        self.assertIn("베타", text)

    def test_dry_run_protected_holdings_are_excluded_from_exit(self):
        # 두 종목 모두 -8% 손절 기준을 크게 밑돌아 보호 없이는 매도 예정이 된다.
        cfg = kt.Config()
        for h in PROTECTED_HOLDINGS:
            ex = kt.evaluate_exit(h["avg_price"], h["cur_price"], h["cur_price"], 0, cfg)
            self.assertEqual(ex["reason_code"], "stop", h["code"])
        other = {
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 5,
            "avg_price": 70_000, "cur_price": 64_000, "evlu_amt": 320_000,
            "evlu_pfls_amt": -30_000, "pnl_pct": -0.086,
        }
        api = FakeApi(balance={"holdings": PROTECTED_HOLDINGS + [other], "summary": default_summary()},
                      prices={"111111": 10_000})
        rows = make_rows([
            ("394420", "리센스메디컬", 7), ("424980", "마이크로투나노", 6), ("111111", "알파", 5),
        ])
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_dry_run(), 0)
        self.assertEqual(api.order_calls, [])
        text = "\n".join(notes)
        # 보호 종목은 매도 예정이 아니라 제외(기존 보유 보호)로 표시
        exit_section = text.split("■ 청산 예정")[1].split("■ 당일 신호")[0]
        exit_lines = [ln for ln in exit_section.splitlines() if ln.strip()]
        protected_lines = [ln for ln in exit_lines if "제외(기존 보유 보호)" in ln]
        self.assertEqual(len(protected_lines), 2)
        self.assertTrue(any("리센스메디컬(394420)" in ln for ln in protected_lines))
        self.assertTrue(any("마이크로투나노(424980)" in ln for ln in protected_lines))
        self.assertNotIn("매도 예정 리센스메디컬", text)
        self.assertNotIn("매도 예정 마이크로투나노", text)
        # 보호되지 않은 종목은 여전히 매도 예정으로 잡힌다
        self.assertIn("매도 예정 삼성전자(005930)", text)
        self.assertIn("손절(-8%)", text)
        # 보호 종목은 신규 매수에서도 여전히 '이미 보유 중'으로 제외
        buy_section = text.split("■ 매수 예정")[1]
        self.assertNotIn("매수 예정 리센스메디컬", buy_section)
        self.assertNotIn("매수 예정 마이크로투나노", buy_section)
        self.assertIn("제외 리센스메디컬(394420) — 이미 보유 중", text)
        self.assertIn("제외 마이크로투나노(424980) — 이미 보유 중", text)
        self.assertEqual(api.price_calls, ["111111"])

    def test_dry_run_orders_error_is_handled(self):
        api = FakeApi(orders_error=kt.KISApiError("KIS 오류: [X] 실패", msg_cd="X", msg1="실패"))
        trader, notes = self._trader(api, rows=make_rows([("111111", "알파", 5)]))
        self.assertEqual(trader.run_dry_run(), 0)
        self.assertEqual(api.order_calls, [])
        self.assertIn("조회 실패", "\n".join(notes))


class TestTraderLive(unittest.TestCase):
    def _trader(self, api, cfg=None, rows=None, now=None, notes=None):
        cfg = cfg or kt.Config(live_trading_enabled=True)
        notes = notes if notes is not None else []
        trader = kt.Trader(
            api, cfg,
            signal_fetcher=lambda day: rows or [],
            notify_fn=notes.append,
            now_fn=lambda: now or kst(2026, 12, 30),
            sleep_fn=lambda s: None,
        )
        return trader, notes

    def test_live_blocked_when_flag_off(self):
        api = FakeApi(prices={"111111": 10_000})
        cfg = kt.Config(live_trading_enabled=False)
        trader, notes = self._trader(api, cfg=cfg, rows=make_rows([("111111", "알파", 7)]))
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(api.order_calls, [])
        self.assertEqual(api.price_calls, [])
        self.assertIn("차단", "\n".join(notes))

    def test_live_place_order_guard_blocks_without_permission(self):
        api = FakeApi()
        cfg = kt.Config(live_trading_enabled=True)
        trader, _ = self._trader(api, cfg=cfg)
        with self.assertRaises(PermissionError):
            trader._place_order("buy", "111111", 1)
        self.assertEqual(api.order_calls, [])
        # 플래그가 꺼진 채 게이트만 통과해도 차단
        trader.cfg = kt.Config(live_trading_enabled=False)
        trader._orders_permitted = True
        with self.assertRaises(PermissionError):
            trader._place_order("buy", "111111", 1)
        self.assertEqual(api.order_calls, [])

    def test_live_skips_holiday_1231_weekend(self):
        for now in (kst(2026, 12, 31, 10, 15), kst(2026, 12, 25, 10, 15), kst(2027, 1, 2, 10, 15)):
            api = FakeApi(prices={"111111": 10_000})
            trader, notes = self._trader(api, rows=make_rows([("111111", "알파", 7)]), now=now)
            self.assertEqual(trader.run_live(), 0)
            self.assertEqual(api.order_calls, [], now)
            self.assertIn("휴장", "\n".join(notes))

    def test_live_skips_outside_order_window(self):
        api = FakeApi(prices={"111111": 10_000})
        trader, notes = self._trader(api, rows=make_rows([("111111", "알파", 7)]), now=kst(2026, 12, 30, 16, 0))
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(api.order_calls, [])
        self.assertIn("주문시간", "\n".join(notes))

    def test_live_daily_buy_limit_and_quantity(self):
        spec = [(f"10000{i}", f"종목{i}", 10 - (i % 3)) for i in range(8)]
        rows = make_rows(spec)
        prices = {f"10000{i}": 10_000 * (i + 1) for i in range(8)}
        api = FakeApi(prices=prices)
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(len(api.order_calls), 5)  # MAX_DAILY_BUYS=5 강제
        for call in api.order_calls:
            self.assertEqual(call["side"], "buy")
            self.assertEqual(call["ord_dvsn"], "01")
            self.assertEqual(call["qty"], 200_000 // prices[call["code"]])
            self.assertEqual(call["price"], 0)
        codes = [c["code"] for c in api.order_calls]
        self.assertEqual(len(codes), len(set(codes)))
        self.assertEqual(len(api.price_calls), 5)  # 6번째 후보는 현재가 조회도 하지 않음(슬롯 소진)
        self.assertNotIn("100002", codes)

    def test_live_duplicate_prevention_and_slots(self):
        today_ymd = "20261230"
        orders = [
            {"ord_dt": today_ymd, "code": "000660", "side": "02", "ord_qty": 3, "canceled": False},
            {"ord_dt": today_ymd, "code": "000661", "side": "02", "ord_qty": 3, "canceled": True},  # 취소 주문은 무시
            {"ord_dt": today_ymd, "code": "005930", "side": "01", "ord_qty": 3, "canceled": False},  # 매도 주문은 무시
        ]
        holdings = [{
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 5,
            "avg_price": 70_000, "cur_price": 71_000, "evlu_amt": 355_000,
            "evlu_pfls_amt": 5_000, "pnl_pct": 0.014,
        }]
        spec = [
            ("005930", "삼성전자", 9),   # 이미 보유 → 제외
            ("000660", "SK하이닉스", 8),  # 당일 매수 → 제외
            ("111111", "알파", 7), ("222222", "베타", 6), ("333333", "감마", 6),
            ("444444", "델타", 5), ("555555", "엡실론", 5),
        ]
        prices = {"111111": 10_000, "222222": 10_000, "333333": 10_000, "444444": 10_000, "555555": 10_000}
        api = FakeApi(balance={"holdings": holdings, "summary": default_summary()}, prices=prices, orders=orders)
        trader, notes = self._trader(api, rows=make_rows(spec))
        self.assertEqual(trader.run_live(), 0)
        bought = [c["code"] for c in api.order_calls if c["side"] == "buy"]
        self.assertNotIn("005930", bought)
        self.assertNotIn("000660", bought)
        self.assertEqual(len(bought), 4)  # 5 - 당일 매수 1종목 = 4슬롯
        self.assertEqual(bought, ["111111", "222222", "333333", "444444"])
        self.assertNotIn("555555", api.price_calls)

    def test_live_protected_holdings_never_sold_even_at_loss(self):
        # 보호 종목 2개 + 일반 보유 1개(-8.6%) → 일반 종목만 매도, 보호 종목은 매도 주문 0건
        other = {
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 5,
            "avg_price": 70_000, "cur_price": 64_000, "evlu_amt": 320_000,
            "evlu_pfls_amt": -30_000, "pnl_pct": -0.086,
        }
        hp = dict(PROTECTED_HOLDINGS[0], cur_price=4_075)
        api = FakeApi(balance={"holdings": [hp, PROTECTED_HOLDINGS[1], other], "summary": default_summary()})
        trader, notes = self._trader(api)
        self.assertEqual(trader.run_live(), 0)
        sells = [c["code"] for c in api.order_calls if c["side"] == "sell"]
        self.assertEqual(sells, ["005930"])
        self.assertNotIn("394420", [c["code"] for c in api.order_calls])
        self.assertNotIn("424980", [c["code"] for c in api.order_calls])
        text = "\n".join(notes)
        self.assertIn("제외(기존 보유 보호) 리센스메디컬(394420)", text)
        self.assertIn("제외(기존 보유 보호) 마이크로투나노(424980)", text)
        self.assertNotIn("매도주문 리센스메디컬", text)
        self.assertNotIn("매도주문 마이크로투나노", text)

    def test_live_protected_holdings_skip_all_exit_rules(self):
        # 손절·익절·트레일링·시간청산 각각의 조건을 만족시켜도 보호 종목은 매도하지 않는다.
        old_entry = "20261215"  # 2026-12-30 기준 10거래일 경과
        orders = [
            {"ord_dt": old_entry, "code": "394420", "side": "02", "ord_qty": 1, "canceled": False},
            {"ord_dt": old_entry, "code": "424980", "side": "02", "ord_qty": 3, "canceled": False},
        ]
        cases = [
            # (설명, 기준가, 고가, 현재가) — 보호 없이 evaluate_exit 하면 청산 사유가 나와야 한다
            ("stop", 11_000, 11_000, 4_075, "stop"),
            ("tp", 11_000, 11_000, 13_000, "tp"),
            ("trail", 11_000, 15_000, 12_500, "trail"),
            ("time", 11_000, 11_000, 11_000, "time"),
        ]
        cfg = kt.Config(live_trading_enabled=True)
        for label, avg, high, cur, want in cases:
            # 조건이 실제로 해당 청산 규칙을 발동시키는지 먼저 확인
            ex = kt.evaluate_exit(avg, cur, high, 10, cfg)
            self.assertIsNotNone(ex, label)
            self.assertEqual(ex["reason_code"], want, label)
            holdings = [
                {"code": "394420", "name": "리센스메디컬", "qty": 1, "ord_psbl_qty": 1,
                 "avg_price": float(avg), "cur_price": cur, "evlu_amt": cur,
                 "evlu_pfls_amt": cur - avg, "pnl_pct": cur / avg - 1.0},
                {"code": "424980", "name": "마이크로투나노", "qty": 3, "ord_psbl_qty": 3,
                 "avg_price": float(avg), "cur_price": cur, "evlu_amt": cur * 3,
                 "evlu_pfls_amt": (cur - avg) * 3, "pnl_pct": cur / avg - 1.0},
            ]
            bars = {
                "394420": [{"date": "20261216", "high": high, "low": cur, "close": cur, "open": cur}],
                "424980": [{"date": "20261216", "high": high, "low": cur, "close": cur, "open": cur}],
            }
            api = FakeApi(balance={"holdings": holdings, "summary": default_summary()},
                          orders=orders, bars=bars)
            trader, notes = self._trader(api, cfg=cfg)
            self.assertEqual(trader.run_live(), 0, label)
            self.assertEqual(api.order_calls, [], f"{label} 케이스에서 보호 종목 매도 주문이 나가면 안 됨")
            text = "\n".join(notes)
            self.assertNotIn("매도주문", text, label)
            self.assertEqual(text.count("제외(기존 보유 보호)"), 2, label)

    def test_live_place_order_guard_blocks_sell_for_protected_codes(self):
        api = FakeApi()
        cfg = kt.Config(live_trading_enabled=True)
        trader, _ = self._trader(api, cfg=cfg)
        trader._orders_permitted = True  # live 게이트를 통과한 상태로 가정
        for code in ("394420", "424980"):
            with self.assertRaises(PermissionError):
                trader._place_order("sell", code, 1)
        self.assertEqual(api.order_calls, [])  # 주문 API 절대 미호출
        # 보호 종목이 아닌 일반 종목 매도와 보호 종목 매수는 이 잠금의 대상이 아니다
        trader._place_order("sell", "005930", 1)
        self.assertEqual(len(api.order_calls), 1)
        self.assertEqual((api.order_calls[0]["code"], api.order_calls[0]["side"]), ("005930", "sell"))
        # 환경변수로 보호 목록을 바꿀 때도 동일하게 차단
        cfg2 = kt.Config(live_trading_enabled=True, exclude_sell_codes=("111111",))
        trader2, _ = self._trader(api, cfg=cfg2)
        trader2._orders_permitted = True
        with self.assertRaises(PermissionError):
            trader2._place_order("sell", "111111", 1)
        self.assertEqual(len(api.order_calls), 1)

    def test_live_exit_sell_stop_loss(self):
        holdings = [{
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 3,
            "avg_price": 70_000, "cur_price": 64_000, "evlu_amt": 320_000,
            "evlu_pfls_amt": -30_000, "pnl_pct": -0.086,
        }]
        api = FakeApi(balance={"holdings": holdings, "summary": default_summary()})
        trader, notes = self._trader(api)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(len(api.order_calls), 1)
        c = api.order_calls[0]
        self.assertEqual(c["side"], "sell")
        self.assertEqual(c["qty"], 3)  # 매도가능수량
        self.assertEqual(c["ord_dvsn"], "01")
        self.assertIn("손절(-8%)", "\n".join(notes))

    def test_live_exit_trailing_uses_daily_highs_since_entry(self):
        holdings = [{
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 5,
            "avg_price": 10_000, "cur_price": 11_400, "evlu_amt": 57_000,
            "evlu_pfls_amt": 7_000, "pnl_pct": 0.14,
        }]
        orders = [{"ord_dt": "20261224", "code": "005930", "side": "02", "ord_qty": 5, "canceled": False}]
        bars = [{"date": "20261226", "high": 12_000, "low": 10_000, "close": 11_500, "open": 10_500}]
        api = FakeApi(balance={"holdings": holdings, "summary": default_summary()}, orders=orders, bars={"005930": bars})
        trader, notes = self._trader(api)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(len(api.order_calls), 1)
        self.assertEqual(api.order_calls[0]["side"], "sell")
        self.assertIn("트레일링", "\n".join(notes))

    def test_live_hold_when_no_exit_rule(self):
        holdings = [{
            "code": "005930", "name": "삼성전자", "qty": 5, "ord_psbl_qty": 5,
            "avg_price": 10_000, "cur_price": 10_300, "evlu_amt": 51_500,
            "evlu_pfls_amt": 1_500, "pnl_pct": 0.03,
        }]
        api = FakeApi(balance={"holdings": holdings, "summary": default_summary()})
        trader, notes = self._trader(api)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(api.order_calls, [])
        self.assertIn("청산", "\n".join(notes))

    def test_live_fail_safe_when_daily_orders_unavailable(self):
        rows = make_rows([("111111", "알파", 7), ("222222", "베타", 6)])
        api = FakeApi(prices={"111111": 10_000, "222222": 10_000},
                      orders_error=kt.KISApiError("KIS 오류: [TTTC0081R] 실패", msg_cd="EGW00201", msg1="초당 거래건수 초과"))
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(api.order_calls, [])
        self.assertIn("신규 매수 중단", "\n".join(notes))

    def test_live_price_error_and_cash_limit(self):
        rows = make_rows([("111111", "알파", 7), ("222222", "베타", 6), ("333333", "감마", 5)])
        api = FakeApi(balance={"holdings": [], "summary": default_summary(d2=150_000)},
                      prices={"222222": 100_000, "333333": 50_000},
                      price_error_codes={"111111"})
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_live(), 0)
        # 111111: 현재가 실패 → 스킵, 222222: 2주=200,000 > 150,000 → 스킵, 333333: 4주=200,000 > 150,000 → 스킵
        self.assertEqual(api.order_calls, [])
        text = "\n".join(notes)
        self.assertIn("현재가 조회 실패", text)
        self.assertIn("부족", text)

    def test_live_partial_cash_allows_next_smaller(self):
        rows = make_rows([("111111", "알파", 7), ("222222", "베타", 6)])
        api = FakeApi(balance={"holdings": [], "summary": default_summary(d2=150_000)},
                      prices={"111111": 40_000, "222222": 70_000})
        # 111111: 5주=200,000 > 150,000 → 스킵 / 222222: 2주=140,000 ≤ 150,000 → 매수
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(len(api.order_calls), 1)
        self.assertEqual(api.order_calls[0]["code"], "222222")
        self.assertEqual(api.order_calls[0]["qty"], 2)

    def test_live_order_failure_reported_and_continues(self):
        rows = make_rows([("111111", "알파", 7), ("222222", "베타", 6)])
        api = FakeApi(prices={"111111": 10_000, "222222": 10_000})
        calls = {"n": 0}

        def failing_order(*args, **kwargs):
            calls["n"] += 1
            if calls["n"] == 1:
                raise kt.KISApiError("KIS 오류(TTTC0802U): [APBK0013] 주문 실패", rt_cd="1", msg_cd="APBK0013", msg1="주문 실패")
            return {"rt_cd": "0", "msg_cd": "APBK0013", "msg1": "주문 전송 완료 되었습니다.", "odno": "1"}

        api.order_cash = failing_order
        trader, notes = self._trader(api, rows=rows)
        self.assertEqual(trader.run_live(), 0)
        self.assertEqual(calls["n"], 2)
        text = "\n".join(notes)
        self.assertIn("매수 실패", text)
        self.assertIn("APBK0013", text)


class TestKISClient(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cache = Path(self.tmp.name) / "token.json"
        self.now = kst(2026, 12, 30, 10, 0)

    def tearDown(self):
        self.tmp.cleanup()

    def _client(self, session, **kw):
        return kt.KISClient(
            "APPKEY-TEST-VALUE-1234", "APPSECRET-TEST-VALUE-5678", "1234567801",
            token_cache_path=self.cache, session=session, now_fn=lambda: self.now, **kw,
        )

    def test_token_cache_reused_across_clients(self):
        token_resp = FakeResponse(200, {"access_token": "TOKEN-SECRET-ABCDEFGH", "expires_in": 86400})
        s1 = FakeSession(post_responses=[token_resp])
        c1 = self._client(s1)
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            t1 = c1.get_access_token()
        self.assertEqual(t1, "TOKEN-SECRET-ABCDEFGH")
        self.assertEqual(len(s1.post_calls), 1)
        self.assertTrue(self.cache.exists())
        self.assertNotIn("TOKEN-SECRET-ABCDEFGH", buf.getvalue())
        self.assertNotIn("APPKEY-TEST-VALUE-1234", buf.getvalue())
        self.assertNotIn("APPSECRET-TEST-VALUE-5678", buf.getvalue())
        self.assertEqual(c1.token_source, "new")

        # 두 번째 클라이언트는 파일 캐시 재사용 → tokenP 미호출
        s2 = FakeSession()
        c2 = self._client(s2)
        buf2 = io.StringIO()
        with contextlib.redirect_stdout(buf2):
            t2 = c2.get_access_token()
        self.assertEqual(t2, "TOKEN-SECRET-ABCDEFGH")
        self.assertEqual(len(s2.post_calls), 0)
        self.assertEqual(c2.token_source, "cache")

        # 캐시 만료 후에는 재발급
        self.now = self.now + timedelta(hours=25)
        s3 = FakeSession(post_responses=[FakeResponse(200, {"access_token": "TOKEN-NEW-VALUE-99999", "expires_in": 86400})])
        c3 = self._client(s3)
        with contextlib.redirect_stdout(io.StringIO()):
            t3 = c3.get_access_token()
        self.assertEqual(t3, "TOKEN-NEW-VALUE-99999")
        self.assertEqual(len(s3.post_calls), 1)

    def test_other_app_key_does_not_reuse_cache(self):
        self.cache.write_text(json.dumps({"access_token": "X", "expires_at": "2099-01-01T00:00:00+09:00", "app_fp": "other"}), encoding="utf-8")
        s = FakeSession(post_responses=[FakeResponse(200, {"access_token": "TOKEN-NEW-123456", "expires_in": 86400})])
        c = self._client(s)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(c.get_access_token(), "TOKEN-NEW-123456")
        self.assertEqual(len(s.post_calls), 1)

    def test_token_issue_error_reports_code_and_description(self):
        s = FakeSession(post_responses=[FakeResponse(403, {"error_code": "EGW00133", "error_description": "접근토큰 발급 잔여횟수가 초과되었습니다."})])
        c = self._client(s)
        with self.assertRaises(kt.KISApiError) as ctx:
            c.get_access_token()
        d = ctx.exception.detail()
        self.assertIn("EGW00133", d)
        self.assertIn("접근토큰", d)

    def test_balance_parsing(self):
        body = {
            "rt_cd": "0", "msg_cd": "MCA00000", "msg1": "정상처리 되었습니다.",
            "output1": [
                {"pdno": "005930", "prdt_name": "삼성전자", "hldg_qty": "5", "ord_psbl_qty": "5",
                 "pchs_avg_pric": "70000.00", "prpr": "71000", "evlu_amt": "355000",
                 "evlu_pfls_amt": "5000", "evlu_pfls_rt": "1.43"},
                {"pdno": "000660", "prdt_name": "SK하이닉스", "hldg_qty": "0", "ord_psbl_qty": "0",
                 "pchs_avg_pric": "0", "prpr": "0", "evlu_amt": "0", "evlu_pfls_amt": "0", "evlu_pfls_rt": "0"},
            ],
            "output2": [{"dnca_tot_amt": "1000000", "nxdy_excc_amt": "900000", "prvs_rcdl_excc_amt": "800000",
                         "tot_evlu_amt": "1155000", "nass_amt": "1155000", "pchs_amt_smtl_amt": "350000",
                         "evlu_amt_smtl_amt": "355000", "evlu_pfls_smtl_amt": "5000",
                         "thdt_buy_amt": "350000", "thdt_sll_amt": "0"}],
        }
        s = FakeSession(
            post_responses=[FakeResponse(200, {"access_token": "TOKEN-ABCDEFGH-1234", "expires_in": 86400})],
            request_responses=[FakeResponse(200, body)],
        )
        c = self._client(s)
        with contextlib.redirect_stdout(io.StringIO()):
            bal = c.get_balance()
        req = s.request_calls[0]
        self.assertEqual(req["method"], "GET")
        self.assertTrue(req["url"].endswith("/uapi/domestic-stock/v1/trading/inquire-balance"))
        self.assertEqual(req["headers"]["tr_id"], "TTTC8434R")
        self.assertEqual(req["params"]["CANO"], "12345678")
        self.assertEqual(req["params"]["ACNT_PRDT_CD"], "01")
        self.assertEqual(bal["summary"]["cash"], 1_000_000)
        self.assertEqual(bal["summary"]["d1"], 900_000)
        self.assertEqual(bal["summary"]["d2"], 800_000)
        self.assertEqual(bal["summary"]["tot_evlu"], 1_155_000)
        self.assertEqual(len(bal["holdings"]), 1)
        h = bal["holdings"][0]
        self.assertEqual((h["code"], h["qty"], h["avg_price"], h["cur_price"]), ("005930", 5, 70_000.0, 71_000))
        self.assertNotIn("12345678", bal["summary"]["masked_account"])
        # 요청 헤더/바디에 토큰 값이 그대로 들어가는 것은 정상(전송용)이지만 로그로는 나가지 않는다

    def test_order_cash_request_shape(self):
        order_body = {"rt_cd": "0", "msg_cd": "APBK0013", "msg1": "주문 전송 완료 되었습니다.",
                      "output": {"ODNO": "0000123456", "ORD_TM": "10:15:01", "KRX_FWDG_ORD_ORGNO": "06010"}}
        s = FakeSession(
            post_responses=[FakeResponse(200, {"access_token": "TOKEN-ABCDEFGH-1234", "expires_in": 86400})],
            request_responses=[FakeResponse(200, order_body), FakeResponse(200, order_body)],
        )
        c = self._client(s)
        with contextlib.redirect_stdout(io.StringIO()):
            res = c.order_cash("005930", 10, "buy")
            c.order_cash("005930", 10, "sell")
        buy_req, sell_req = s.request_calls
        self.assertEqual(buy_req["method"], "POST")
        self.assertTrue(buy_req["url"].endswith("/uapi/domestic-stock/v1/trading/order-cash"))
        self.assertEqual(buy_req["headers"]["tr_id"], "TTTC0802U")
        self.assertEqual(sell_req["headers"]["tr_id"], "TTTC0801U")
        body = buy_req["json"]
        self.assertEqual(body["CANO"], "12345678")
        self.assertEqual(body["ACNT_PRDT_CD"], "01")
        self.assertEqual(body["PDNO"], "005930")
        self.assertEqual(body["ORD_DVSN"], "01")
        self.assertEqual(body["ORD_QTY"], "10")
        self.assertEqual(body["ORD_UNPR"], "0")
        self.assertEqual(body["EXCG_ID_DVSN_CD"], "KRX")
        self.assertEqual(res["odno"], "0000123456")

    def test_api_error_reports_msg_cd_msg1(self):
        s = FakeSession(
            post_responses=[FakeResponse(200, {"access_token": "TOKEN-ABCDEFGH-1234", "expires_in": 86400})],
            request_responses=[FakeResponse(200, {"rt_cd": "1", "msg_cd": "EGW00601", "msg1": "조회할 계좌가 없습니다."})],
        )
        c = self._client(s)
        with contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(kt.KISApiError) as ctx:
                c.get_balance()
        self.assertEqual(ctx.exception.msg_cd, "EGW00601")
        self.assertEqual(ctx.exception.msg1, "조회할 계좌가 없습니다.")
        d = ctx.exception.detail()
        self.assertIn("rt_cd=1", d)
        self.assertIn("msg_cd=EGW00601", d)
        self.assertIn("조회할 계좌가 없습니다.", d)

    def test_expired_token_reauth_once(self):
        s = FakeSession(
            post_responses=[
                FakeResponse(200, {"access_token": "TOKEN-OLD-1234567890", "expires_in": 86400}),
                FakeResponse(200, {"access_token": "TOKEN-NEW-1234567890", "expires_in": 86400}),
            ],
            request_responses=[
                FakeResponse(200, {"rt_cd": "1", "msg_cd": "EGW00123", "msg1": "기간이 만료된 token 입니다."}),
                FakeResponse(200, {"rt_cd": "0", "msg_cd": "MCA00000", "msg1": "정상처리 되었습니다.",
                                   "output1": [], "output2": [{"dnca_tot_amt": "0", "nxdy_excc_amt": "0", "prvs_rcdl_excc_amt": "0",
                                                                "tot_evlu_amt": "0", "nass_amt": "0"}]}),
            ],
        )
        c = self._client(s)
        with contextlib.redirect_stdout(io.StringIO()):
            bal = c.get_balance()
        self.assertEqual(bal["summary"]["cash"], 0)
        self.assertEqual(len(s.post_calls), 2)
        self.assertEqual(len(s.request_calls), 2)
        self.assertEqual(s.request_calls[1]["headers"]["authorization"], "Bearer TOKEN-NEW-1234567890")

    def test_order_cash_invalid_side(self):
        c = self._client(FakeSession())
        with self.assertRaises(ValueError):
            c.order_cash("005930", 1, "hold")


class TestTelegram(unittest.TestCase):
    def test_send_telegram_escapes_html_and_chunks(self):
        calls = []

        class R:
            status_code = 200

        def poster(url, json=None, timeout=None):
            calls.append((url, json))
            return R()

        text = "테스트 <b>굵게</b> " + ("가" * 4000)
        ok = kt.send_telegram(text, token="123:ABC", chat_ids=["111", "222"], poster=poster)
        self.assertGreaterEqual(ok, 4)  # 2명 × 2청크 이상
        self.assertTrue(all("parse_mode" in c[1] and c[1]["parse_mode"] == "HTML" for c in calls))
        self.assertIn("&lt;b&gt;", calls[0][1]["text"])
        self.assertNotIn("<b>", calls[0][1]["text"])
        self.assertEqual(len({c[1]["chat_id"] for c in calls}), 2)

    def test_send_telegram_without_token(self):
        with mock.patch.dict(os.environ, {"TELEGRAM_BOT_TOKEN": ""}):
            self.assertEqual(kt.send_telegram("hi", chat_ids=["1"]), 0)

    def test_get_telegram_chat_ids_env_only(self):
        with mock.patch.dict(os.environ, {"TELEGRAM_CHAT_ID": "999"}):
            self.assertEqual(kt.get_telegram_chat_ids(None), ["999"])
            self.assertEqual(kt.get_telegram_chat_ids(None), ["999"])  # 중복 없음


class FakeQuery:
    def __init__(self, rows):
        self.rows = rows
        self._eq = {}
        self._in = {}
        self._start = 0
        self._end = 999

    def select(self, *a, **k):
        return self

    def eq(self, col, val):
        self._eq[col] = val
        return self

    def in_(self, col, vals):
        self._in[col] = list(vals)
        return self

    def order(self, *a, **k):
        return self

    def range(self, start, end):
        self._start, self._end = start, end
        return self

    def execute(self):
        rows = [r for r in self.rows
                if all(r.get(c) == v for c, v in self._eq.items())
                and all(r.get(c) in v for c, v in self._in.items())]
        rows = sorted(rows, key=lambda r: str(r.get("code")))[self._start:self._end + 1]

        class Res:
            data = rows
        return Res()


class FakeSupabase:
    def __init__(self, rows):
        self.rows = rows

    def table(self, name):
        assert name == "signals"
        return FakeQuery(self.rows)


class TestFetchDaySignals(unittest.TestCase):
    def test_fetch_filters_and_dedupes(self):
        rows = [
            {"date": SIGNAL_DATE, "code": "005930", "name": "삼성전자", "market": "KOSPI", "signal_type": "A", "signal_name": "골든크로스"},
            {"date": SIGNAL_DATE, "code": "005930", "name": "삼성전자", "market": "KOSPI", "signal_type": "A", "signal_name": "골든크로스"},  # 중복
            {"date": SIGNAL_DATE, "code": "005930", "name": "삼성전자", "market": "KOSPI", "signal_type": "B", "signal_name": "MACD"},
            {"date": SIGNAL_DATE, "code": "ABC", "name": "이상", "market": "KOSPI", "signal_type": "A", "signal_name": "x"},
            {"date": "2026-12-29", "code": "000660", "name": "어제", "market": "KOSPI", "signal_type": "A", "signal_name": "x"},
            {"date": SIGNAL_DATE, "code": "111111", "name": "미국", "market": "NASDAQ", "signal_type": "A", "signal_name": "x"},
        ]
        out = kt.fetch_day_signals(FakeSupabase(rows), SIGNAL_DATE)
        self.assertEqual(len(out), 2)
        self.assertEqual({o["code"] for o in out}, {"005930"})
        self.assertEqual({o["signal_type"] for o in out}, {"A", "B"})


class TestConfigSafetyInMain(unittest.TestCase):
    def test_main_live_without_flag_blocks_before_kis_env(self):
        """LIVE_TRADING_ENABLED 가 없으면 KIS 환경변수·텔레그램 없이도 주문 없이 차단 종료."""
        env = {k: v for k, v in os.environ.items() if not k.startswith(("KIS_", "TELEGRAM_", "LIVE_TRADING"))}
        buf = io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True):
            with contextlib.redirect_stdout(buf):
                rc = kt.main(["--mode", "live", "--no-telegram"])
        self.assertEqual(rc, 0)
        self.assertIn("차단", buf.getvalue())
        self.assertNotIn("토큰", buf.getvalue())

    def test_main_check_balance_missing_env_reports_names_only(self):
        env = {k: v for k, v in os.environ.items() if not k.startswith(("KIS_", "TELEGRAM_", "LIVE_TRADING"))}
        buf = io.StringIO()
        with mock.patch.dict(os.environ, env, clear=True):
            with contextlib.redirect_stdout(buf):
                rc = kt.main(["--mode", "check_balance", "--no-telegram"])
        self.assertEqual(rc, 1)
        out = buf.getvalue()
        self.assertIn("KIS_APP_KEY", out)
        self.assertIn("KIS_APP_SECRET", out)
        self.assertIn("KIS_ACCOUNT_NO", out)
        self.assertIn("누락", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
