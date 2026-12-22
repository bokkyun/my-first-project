#!/usr/bin/env python3
"""미국주식 일일 스캔 — S&P 500 + 나스닥 100 (인수인계서 2026-12-21 기준).

알림 ① 기술적 시그널 5건 이상(상세+재무) / 4건(이름만)
알림 ② 저항선 돌파 후 눌림목: BOS 돌파 완료 + 현재가가 눌림목 구간 ±1% 안 + 1차 손익비 ≥ 1.5
       (돌파 거래량은 탈락 조건이 아니라 ✓ 확인 / ⚠️ 부족(참고) 표시)
알림 ③ SEC EDGAR 재무 숫자 첨부

기본은 미리보기(dry-run): 텔레그램·Supabase·상태 파일을 건드리지 않는다.
  python us_scan.py                    # 미리보기만
  python us_scan.py --send             # 활성 구독자 전원에게 실제 발송 (승인 후에만)
  python us_scan.py --date 2026-12-18  # 과거 거래일 재현
비밀값(TELEGRAM_BOT_TOKEN, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)은 환경변수 이름으로만 읽고 출력하지 않는다.
"""
import argparse
import html
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pandas as pd
import requests

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from us_signals import SIGNAL_DEFS, detect_signals  # noqa: E402
import us_finance  # noqa: E402

WORK = os.environ.get("US_SCAN_WORK", os.path.join(HERE, "work"))
UNIVERSE_CACHE = os.path.join(WORK, "us_universe_cache.json")
STATE_FILE = os.path.join(WORK, "us_alert_state.json")
FIN_CACHE = os.path.join(WORK, "us_finance_cache")
UA_WIKI = "MoneyCalStockScanner/1.0 (https://moneycalai.com; admin@moneyplan.ai.kr)"
MAX_AGE_DAYS = 7
ET = ZoneInfo("America/New_York")
KST = ZoneInfo("Asia/Seoul")

ENTRY_ZONE_TOLERANCE = 0.01
ENTRY_MIN_RR1 = 1.5
ENTRY_ALERT_MAX_STOCKS = 12
ALERT_MAX_CHARS = 3800
ENTRY_SIGNAL_TYPE = "PRICE_ACTION_ENTRY_LONG"
ENTRY_SIGNAL_CATEGORY = "프라이스액션"
ENTRY_SIGNAL_NAME = "🎯 저항선돌파 눌림목"
DISCLAIMER = "⚠️ 투자 판단 및 책임은 본인에게 있습니다. 이 메시지는 투자 권유가 아닙니다."
WEEKDAY_KO = "월화수목금토일"


def log(msg):
    print(msg, flush=True)


# ── 1. 유니버스 ─────────────────────────────────────────
def _wiki_tables(page):
    r = requests.get("https://en.wikipedia.org/w/api.php",
                     params={"action": "parse", "page": page, "prop": "text",
                             "format": "json", "formatversion": "2"},
                     headers={"User-Agent": UA_WIKI}, timeout=25)
    r.raise_for_status()
    return pd.read_html(io.StringIO(r.json()["parse"]["text"]), flavor="lxml")


def _bad_name(name):
    return any(w in name for w in ("ETF", "Fund", "Preferred"))


def build_universe():
    sp = next(t for t in _wiki_tables("List of S&P 500 companies") if "Symbol" in [str(c) for c in t.columns])
    nd = next(t for t in _wiki_tables("List of NASDAQ-100 companies") if "Ticker" in [str(c) for c in t.columns])
    items = {}
    for _, r in sp.iterrows():
        sym = str(r["Symbol"]).strip().upper().replace(".", "-")
        name = str(r["Security"]).strip()
        if not _bad_name(name):
            items.setdefault(sym, {"symbol": sym, "name": name, "market": "SP500"})
    for _, r in nd.iterrows():
        sym = str(r["Ticker"]).strip().upper().replace(".", "-")
        name = str(r["Company"]).strip()
        if not _bad_name(name):
            items.setdefault(sym, {"symbol": sym, "name": name, "market": "NASDAQ"})
    stats = {"sp500": len(sp), "nasdaq100": len(nd)}
    return sorted(items.values(), key=lambda x: x["symbol"]), stats


def load_universe():
    os.makedirs(WORK, exist_ok=True)
    if os.path.exists(UNIVERSE_CACHE):
        with open(UNIVERSE_CACHE, encoding="utf-8") as f:
            c = json.load(f)
        if (time.time() - c.get("saved_ts", 0)) / 86400 < MAX_AGE_DAYS:
            return c["items"], c.get("stats", {})
    try:
        items, stats = build_universe()
        tmp = UNIVERSE_CACHE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"saved_ts": time.time(), "items": items, "stats": stats}, f, ensure_ascii=False, indent=1)
        os.replace(tmp, UNIVERSE_CACHE)
        return items, stats
    except Exception as e:
        if os.path.exists(UNIVERSE_CACHE):
            log(f"[유니버스] 갱신 실패({e}) — 기존 캐시 사용")
            with open(UNIVERSE_CACHE, encoding="utf-8") as f:
                c = json.load(f)
            return c["items"], c.get("stats", {})
        raise


# ── 2. 가격 ────────────────────────────────────────────
def _fetch_one(sym, start):
    import FinanceDataReader as fdr
    for attempt in range(2):
        try:
            df = fdr.DataReader(sym, start)
            if df is not None and len(df):
                return df
        except Exception:
            pass
        if attempt == 0:
            time.sleep(1.0)
    return None


def drop_unfinished_bar(df, now_et):
    """미국 정규장이 아직 안 끝났으면(당일 16:30 ET 전) 오늘 봉은 진행 중이라 뺀다."""
    if df is None or not len(df):
        return df
    last = pd.Timestamp(df.index[-1]).date()
    if last >= now_et.date() and now_et.hour * 60 + now_et.minute < 16 * 60 + 30:
        return df.iloc[:-1]
    return df


def prefetch(universe, start, workers=8):
    now_et = datetime.now(ET)
    prices, failed, short = {}, [], []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {it["symbol"]: ex.submit(_fetch_one, it["symbol"], start) for it in universe}
        for sym, fu in futs.items():
            df = drop_unfinished_bar(fu.result(), now_et)
            if df is None:
                failed.append(sym)
                continue
            df = df[["Open", "High", "Low", "Close", "Volume"]].dropna(subset=["Close"])
            if len(df) < 60:
                short.append(f"{sym}({len(df)}봉)")
                continue
            prices[sym] = df
    return prices, failed, short


# ── 3. 프라이스 액션 (머니캘 차트분석기 priceAction.js 그대로) ─────────
def run_price_action(prices):
    payload = {}
    for sym, df in prices.items():
        tail = df.iloc[-120:]
        payload[sym] = [{"date": str(i)[:10], "open": float(r.Open), "high": float(r.High),
                         "low": float(r.Low), "close": float(r.Close), "volume": float(r.Volume or 0)}
                        for i, r in tail.iterrows()]
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(payload, f)
        path = f.name
    try:
        out = subprocess.run(["node", os.path.join(HERE, "price_action_runner.mjs"), path],
                             capture_output=True, text=True, check=True, timeout=240)
        return json.loads(out.stdout)
    finally:
        os.unlink(path)


def evaluate_entry(a):
    """Python price_action.evaluate_entry_signal 기준: 거래량은 표시만, qualifies에 영향 없음.
    rr1 = (1차목표 − 구간 중간값) / (구간 중간값 − 손절)."""
    res = {"qualifies": False}
    if not a or a.get("error") or not a.get("entry"):
        return res
    e, rr, price = a["entry"], a.get("riskReward") or {}, a["currentPrice"]
    stop = a.get("stop")
    rr1 = rr.get("ratio1")
    in_zone = (e["low"] * (1 - ENTRY_ZONE_TOLERANCE) <= price <= e["high"] * (1 + ENTRY_ZONE_TOLERANCE)
               and (stop is None or price > stop))
    vc = a.get("volumeCheck") or {}
    vok = vc.get("ok") if vc.get("ok") in (True, False) else None
    res.update({
        "qualifies": bool(e["confirmed"] and in_zone and rr1 is not None and rr1 >= ENTRY_MIN_RR1),
        "confirmed": e["confirmed"], "inZone": in_zone,
        "entryLow": e["low"], "entryHigh": e["high"], "close": price, "stop": stop,
        "target1": rr.get("target1"), "target2": rr.get("target2"), "rr1": rr1, "rr2": rr.get("ratio2"),
        "volumeOk": vok, "volumeRatio": vc.get("ratio"), "trendLabel": a.get("trendLabel"),
        "bos": a.get("bos"),
    })
    return res


# ── 4. 표시 ────────────────────────────────────────────
def fmt_usd(v, digits=2):
    return "-" if v is None else f"${v:,.{digits}f}"


def fmt_big(v, unit="USD"):
    if v is None:
        return None
    base = (unit or "USD").split("/")[0]
    sym = {"USD": "$", "EUR": "€", "CNY": "¥", "GBP": "£", "JPY": "¥"}.get(base, base + " ")
    a = abs(v)
    sign = "-" if v < 0 else ""
    if "/" in (unit or ""):          # EPS
        return f"{sign}{sym}{a:,.2f}"
    if a >= 1e12:
        return f"{sign}{sym}{a / 1e12:.2f}T"
    if a >= 1e9:
        return f"{sign}{sym}{a / 1e9:.2f}B"
    if a >= 1e6:
        return f"{sign}{sym}{a / 1e6:.1f}M"
    return f"{sign}{sym}{a:,.0f}"


def finance_lines(fin):
    if not fin:
        return ["재무: SEC 재무 없음"]
    fl, ins = fin.get("flow", {}), fin.get("instant", {})
    parts = []
    for key, label in (("revenue", "매출"), ("operating_income", "영업이익"), ("net_income", "순이익"), ("eps", "EPS")):
        x = fl.get(key)
        if x and x.get("val") is not None:
            parts.append(f"{label} {fmt_big(x['val'], x.get('unit'))}")
    lines = []
    rev = fl.get("revenue") or fl.get("net_income")
    if parts:
        fy = (rev or {}).get("end", "")[:4]
        lines.append(f"재무(FY{fy}·SEC): " + " · ".join(parts))
    parts2, end2 = [], None
    for key, label in (("assets", "자산"), ("liabilities", "부채"), ("equity", "자본")):
        x = ins.get(key)
        if x and x.get("val") is not None:
            parts2.append(f"{label} {fmt_big(x['val'], x.get('unit'))}")
            end2 = end2 or x.get("end")
    if parts2:
        lines.append(" · ".join(parts2) + (f" ({end2})" if end2 else ""))
    return lines or ["재무: SEC 재무 없음"]


def date_label(d):
    dt = datetime.strptime(d, "%Y-%m-%d")
    return f"{d}({WEEKDAY_KO[dt.weekday()]})"


def build_m1(target, n_scanned, big, four, fins):
    if not big and not four:
        return None
    head = [f"🇺🇸 <b>미국주식 매수시그널 — 5건 이상 {len(big)}종목</b>",
            f"📅 {date_label(target)} 미국장 종가 기준 · S&amp;P500+나스닥100 {n_scanned}종목 스캔", ""]
    tail = []
    if four:
        tail = ["", f"<b>[4건 · {len(four)}종목]</b>",
                "  " + ", ".join(f"{g['symbol']}({html.escape(g['name'])})" for g in four)]
    tail += ["", DISCLAIMER]
    body = []
    if big:
        body.append(f"<b>[5건 이상 · {len(big)}종목]</b>")
        for i, g in enumerate(big):
            blk = [f"  • <b>{html.escape(g['name'])}</b>({g['symbol']}) [{g['market']}] · {len(g['signals'])}건",
                   "      " + ", ".join(g["signals"])]
            blk += ["      " + html.escape(l) for l in finance_lines(fins.get(g["symbol"]))]
            if len("\n".join(head + body + blk + tail)) > ALERT_MAX_CHARS:
                body.append(f"  … 외 {len(big) - i}종목")
                break
            body += blk
    else:
        body.append("<b>[5건 이상]</b> 오늘은 5건 이상 종목이 없습니다.")
    return "\n".join(head + body + tail)


def entry_block(c, fins):
    s = c["entry"]
    lines = [f"  • <b>{html.escape(c['name'])}</b>({c['symbol']}) [{c['market']}] · 시그널 {c['signalCount']}건",
             f"      현재가 {fmt_usd(s['close'])} · 눌림목 구간 {fmt_usd(s['entryLow'])} ~ {fmt_usd(s['entryHigh'])}"]
    if s["volumeRatio"] is not None:
        if s["volumeOk"]:
            lines.append(f"      돌파 거래량 20일 평균의 {s['volumeRatio']:.2f}배 ✓")
        else:
            lines.append(f"      ⚠️ 돌파 거래량 20일 평균의 {s['volumeRatio']:.2f}배 (부족)")
    rr2 = f" / 2차 1 : {s['rr2']:.2f}" if s.get("rr2") is not None else ""
    lines.append(f"      손절 {fmt_usd(s['stop'])} · 1차목표 {fmt_usd(s['target1'])} · 손익비 1 : {s['rr1']:.2f}{rr2}")
    if c["symbol"] in fins:
        lines += ["      " + html.escape(l) for l in finance_lines(fins[c["symbol"]])]
    return lines


def build_m2(target, cands, fins):
    if not cands:
        return None
    head = ["🎯 <b>저항선 돌파 후 눌림목</b>",
            f"📅 {date_label(target)} 미국장 종가 기준 · 현재가가 눌림목 구간 안 + 손익비 1차 1.5 이상",
            "📊 돌파 거래량 20일 평균 1.5배 이상 ✓ / 미만은 ⚠️ 거래량 부족 참고로 함께 표시", ""]
    tail = ["", DISCLAIMER]
    ok = [c for c in cands if c["entry"]["volumeOk"] is True]
    rest = [c for c in cands if c["entry"]["volumeOk"] is not True]
    body, shown = [], 0
    for title, group in ((f"<b>✓ 거래량 확인 ({len(ok)}종목)</b>", ok), (f"<b>⚠️ 거래량 부족 — 참고 ({len(rest)}종목)</b>", rest)):
        if not group:
            continue
        sec = ([""] if body else []) + [title]
        added = False
        for c in group:
            blk = entry_block(c, fins)
            if shown >= ENTRY_ALERT_MAX_STOCKS or len("\n".join(head + body + sec + blk + tail)) > ALERT_MAX_CHARS:
                break
            sec += blk
            shown += 1
            added = True
        if added:
            body += sec
    if shown < len(cands):
        body.append(f"  … 외 {len(cands) - shown}종목")
    return "\n".join(head + body + tail)


# ── 5. 텔레그램·Supabase (실제 발송은 --send 일 때만) ─────────────
def _sb_headers():
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    return {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def get_active_subscribers():
    url = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/telegram_subscribers"
    r = requests.get(url, params={"select": "chat_id", "is_active": "eq.true"}, headers=_sb_headers(), timeout=15)
    r.raise_for_status()
    return [row["chat_id"] for row in r.json()]


def send_telegram_to_all(message, subscribers):
    token = os.environ["TELEGRAM_BOT_TOKEN"]
    url = f"https://api.telegram.org/bot{token}/sendMessage"
    ok = fail = 0
    for chat_id in subscribers:
        try:
            r = requests.post(url, json={"chat_id": chat_id, "text": message, "parse_mode": "HTML"}, timeout=10)
            if r.status_code == 200:
                ok += 1
            else:
                fail += 1
                if r.status_code in (400, 403):
                    sb = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/telegram_subscribers"
                    requests.patch(sb, params={"chat_id": f"eq.{chat_id}"}, json={"is_active": False},
                                   headers=_sb_headers(), timeout=10)
                    log("  [텔레그램] 봇을 차단한 구독자 1명 자동 해제")
        except requests.RequestException as e:
            fail += 1
            log(f"  [텔레그램] 전송 실패: {type(e).__name__}")   # 예외 메시지에 토큰 URL이 섞일 수 있어 이름만
        time.sleep(0.05)
    log(f"[텔레그램] 발송 완료 — 성공 {ok}명 / 실패 {fail}명")


def upsert_signals(rows):
    url = os.environ["SUPABASE_URL"].rstrip("/") + "/rest/v1/signals"
    h = {**_sb_headers(), "Prefer": "resolution=merge-duplicates"}
    for i in range(0, len(rows), 50):
        r = requests.post(url, params={"on_conflict": "date,code,signal_type"}, json=rows[i:i + 50], headers=h, timeout=20)
        r.raise_for_status()
    log(f"[Supabase] signals {len(rows)}행 적재")


def load_state():
    if os.path.exists(STATE_FILE):
        with open(STATE_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_state(state):
    os.makedirs(WORK, exist_ok=True)
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=1)
    os.replace(tmp, STATE_FILE)


# ── 메인 ───────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--send", action="store_true", help="활성 구독자에게 실제 발송(승인 후에만)")
    ap.add_argument("--save-signals", action="store_true", help="Supabase signals 테이블에 적재")
    ap.add_argument("--date", help="대상 거래일 YYYY-MM-DD (기본: 데이터 마지막 완성 봉)")
    ap.add_argument("--max-finance", type=int, default=15)
    ap.add_argument("--no-finance", action="store_true")
    ap.add_argument("--force", action="store_true", help="이미 처리한 거래일이어도 다시 보냄")
    ap.add_argument("--out", help="결과 JSON 저장 경로")
    args = ap.parse_args()

    t0 = time.time()
    universe, ustats = load_universe()
    log(f"[유니버스] {len(universe)}종목 (S&P500 {ustats.get('sp500', '?')} · 나스닥100 {ustats.get('nasdaq100', '?')})")

    start = (datetime.now() - timedelta(days=400)).strftime("%Y-%m-%d")
    prices, failed, short = prefetch(universe, start)
    log(f"[가격] 성공 {len(prices)} / 실패 {len(failed)} / 60봉 미만 스킵 {len(short)} ({time.time() - t0:.1f}초)")
    if failed:
        log(f"  실패: {', '.join(failed[:30])}")
    if short:
        log(f"  스킵: {', '.join(short[:30])}")
    if not prices:
        log("[중단] 가격 데이터를 하나도 받지 못했습니다.")
        return 2

    if args.date:
        target = args.date
        prices = {s: df[df.index <= pd.Timestamp(target)] for s, df in prices.items()}
        prices = {s: df for s, df in prices.items() if len(df) >= 60 and str(df.index[-1])[:10] == target}
    else:
        target = Counter(str(df.index[-1])[:10] for df in prices.values()).most_common(1)[0][0]
        prices = {s: df for s, df in prices.items() if str(df.index[-1])[:10] == target}
    log(f"[대상 거래일] {target} (분석 종목 {len(prices)})")

    state = load_state()
    if args.send and not args.force and state.get("last_processed_date") == target:
        log(f"[무변동] {target}은 이미 처리한 거래일입니다(미국 휴장일 등). 발송하지 않습니다.")
        return 0

    meta = {it["symbol"]: it for it in universe}
    groups, rows = {}, []
    for sym, df in prices.items():
        sigs = detect_signals(df, {target})
        names = []
        for s in sigs:
            d = SIGNAL_DEFS[s["signal_type"]]
            if d["name"] not in names:
                names.append(d["name"])
            rows.append({"date": target, "code": sym, "name": meta[sym]["name"], "market": meta[sym]["market"],
                         "signal_type": s["signal_type"], "signal_category": d["category"], "signal_name": d["name"]})
        if names:
            groups[sym] = {"symbol": sym, "name": meta[sym]["name"], "market": meta[sym]["market"], "signals": names}
    dist = Counter(len(g["signals"]) for g in groups.values())
    big = sorted([g for g in groups.values() if len(g["signals"]) >= 5], key=lambda g: (-len(g["signals"]), g["symbol"]))
    four = sorted([g for g in groups.values() if len(g["signals"]) == 4], key=lambda g: g["symbol"])
    log(f"[시그널] {len(rows)}건 / {len(groups)}종목 · 5건 이상 {len(big)} · 4건 {len(four)} · 분포 {dict(sorted(dist.items()))}")

    pa = run_price_action(prices)
    cands = []
    for sym, a in pa.items():
        ev = evaluate_entry(a)
        if ev["qualifies"]:
            cands.append({"symbol": sym, "name": meta[sym]["name"], "market": meta[sym]["market"],
                          "signalCount": len(groups.get(sym, {}).get("signals", [])), "entry": ev})
    cands.sort(key=lambda c: (0 if c["entry"]["volumeOk"] is True else 1, -c["entry"]["rr1"], -c["signalCount"], c["symbol"]))
    log(f"[눌림목] 후보 {len(cands)} (✓ {sum(1 for c in cands if c['entry']['volumeOk'] is True)}) "
        + ", ".join(f"{c['symbol']} {c['entry']['rr1']:.2f}" for c in cands))

    fins = {}
    if not args.no_finance:
        want = [g["symbol"] for g in big] + [c["symbol"] for c in cands[:ENTRY_ALERT_MAX_STOCKS]]
        want = list(dict.fromkeys(want))[: args.max_finance]
        if want:
            cmap = us_finance.cik_map()
            for sym in want:
                cik = cmap.get(sym)
                if not cik:
                    continue
                try:
                    fins[sym] = us_finance.fetch_finance_cached(cik, FIN_CACHE)
                except Exception as e:
                    log(f"  [SEC] {sym} 실패: {type(e).__name__}")
            log(f"[SEC 재무] {len(fins)}/{len(want)}종목")

    m1 = build_m1(target, len(prices), big, four, fins)
    m2 = build_m2(target, cands, fins)
    msgs = [m for m in (m1, m2) if m]
    for i, m in enumerate(msgs, 1):
        log(f"\n===== 텔레그램 미리보기 {i}/{len(msgs)} ({len(m)}자) =====\n{m}")
    assert all("노란선" not in m for m in msgs)

    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump({"target_date": target, "scanned": len(prices), "failed": failed, "short": short,
                       "signal_rows": len(rows), "groups": groups, "big": [g["symbol"] for g in big],
                       "four": [g["symbol"] for g in four], "entry_candidates": cands,
                       "finance": fins, "messages": msgs}, f, ensure_ascii=False, indent=1, default=str)

    if not args.send:
        log("\n[미리보기] 텔레그램·Supabase·상태 파일은 건드리지 않았습니다.")
        return 0

    if args.save_signals:
        entry_rows = [{"date": target, "code": c["symbol"], "name": c["name"], "market": c["market"],
                       "signal_type": ENTRY_SIGNAL_TYPE, "signal_category": ENTRY_SIGNAL_CATEGORY,
                       "signal_name": ENTRY_SIGNAL_NAME} for c in cands]
        upsert_signals(rows + entry_rows)
    for v in ("TELEGRAM_BOT_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"):
        if not os.environ.get(v):
            log(f"[텔레그램] 환경변수 {v} 없음 — 발송 생략")
            return 3
    subs = get_active_subscribers()
    log(f"[텔레그램] 활성 구독자 {len(subs)}명")
    if subs:
        for m in msgs:
            send_telegram_to_all(m, subs)
    save_state({"last_processed_date": target, "alerted_entry_codes": [c["symbol"] for c in cands],
                "updated_at": datetime.now(KST).isoformat(timespec="seconds")})
    return 0


if __name__ == "__main__":
    sys.exit(main())
