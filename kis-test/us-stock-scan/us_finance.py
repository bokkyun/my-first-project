"""SEC EDGAR 공개 API 재무 숫자 (키 없음) — 인수인계서 §6-4 구현.
User-Agent 필수, 전역 초당 10요청 이하, 24시간 캐시.
"""
import json
import os
import threading
import time
from datetime import date

import requests

UA_SEC = "MoneyCal Stock Scanner admin@moneyplan.ai.kr"   # 형식: 앱이름 연락이메일 (인수인계서 지정값)
H = {"User-Agent": UA_SEC, "Accept-Encoding": "gzip, deflate", "Accept": "application/json"}
FLOW_FORMS = {"10-K", "10-Q", "20-F", "40-F", "6-K", "10-K/A", "20-F/A"}
CACHE_TTL = 24 * 3600

_lock = threading.Lock()
_last = [0.0]


def _get(url):
    """전역 rate limiter(요청 간 0.15초) + 429/503/타임아웃 1회 재시도."""
    for attempt in range(2):
        with _lock:
            wait = 0.15 - (time.time() - _last[0])
            if wait > 0:
                time.sleep(wait)
            _last[0] = time.time()
        try:
            r = requests.get(url, headers=H, timeout=20)
        except requests.RequestException:
            if attempt == 0:
                time.sleep(1.5)
                continue
            return None
        if r.status_code in (429, 503) and attempt == 0:
            time.sleep(1.5)
            continue
        return r
    return None


def cik_map():
    r = _get("https://www.sec.gov/files/company_tickers.json")
    if r is None or r.status_code != 200:
        return {}
    return {v["ticker"].upper(): str(v["cik_str"]).zfill(10) for v in r.json().values()}


def sec_concept(cik, tag, taxonomy="us-gaap"):
    r = _get(f"https://data.sec.gov/api/xbrl/companyconcept/CIK{cik}/{taxonomy}/{tag}.json")
    if r is None or r.status_code != 200:
        return None
    try:
        return r.json()
    except ValueError:
        return None


def pick(jj, mode):
    """mode='annual' → 기간 300~400일·flow form만. mode='instant' → start 없음. 최신 (end, filed)."""
    best = None
    for unit, arr in (jj.get("units") or {}).items():
        for x in arr:
            if mode == "instant":
                if x.get("start") is not None:
                    continue
                if x.get("form") == "DEF 14A":
                    continue
            else:
                if x.get("start") is None or x.get("form") not in FLOW_FORMS:
                    continue
                try:
                    d = (date.fromisoformat(x["end"]) - date.fromisoformat(x["start"])).days
                except Exception:
                    continue
                if not (300 <= d <= 400):
                    continue
            key = (x["end"], x.get("filed") or "")
            if best is None or key > best[0]:
                best = (key, unit, x)
    return (best[1], best[2]) if best else (None, None)


CHAINS_FLOW = {
    "revenue": ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"],
    "operating_income": ["OperatingIncomeLoss"],
    "net_income": ["NetIncomeLoss", "ProfitLoss"],
    "eps": ["EarningsPerShareDiluted", "EarningsPerShareBasic"],
}
CHAINS_INST = {
    "assets": ["Assets"],
    "liabilities": ["Liabilities"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
}


def fetch_finance(cik):
    out = {"flow": {}, "instant": {}}
    for name, chain in CHAINS_FLOW.items():
        best = None
        for tag in chain:
            jj = sec_concept(cik, tag)
            if not jj:
                continue
            unit, item = pick(jj, "annual")
            if item and (best is None or item["end"] > best["end"]):
                best = {"tag": tag, "unit": unit, **{k: item.get(k) for k in ("start", "end", "val", "form", "filed")}}
        out["flow"][name] = best
    for name, chain in CHAINS_INST.items():
        best = None
        for tag in chain:
            jj = sec_concept(cik, tag)
            if not jj:
                continue
            unit, item = pick(jj, "instant")
            if item and (best is None or item["end"] > best["end"]):
                best = {"tag": tag, "unit": unit, **{k: item.get(k) for k in ("end", "val", "form", "filed")}}
        out["instant"][name] = best
    # 부채 폴백: Liabilities 없음 → LiabilitiesAndStockholdersEquity − StockholdersEquity
    if not out["instant"]["liabilities"] and out["instant"]["equity"]:
        jj = sec_concept(cik, "LiabilitiesAndStockholdersEquity")
        if jj:
            unit, item = pick(jj, "instant")
            if item and item["end"] == out["instant"]["equity"]["end"]:
                out["instant"]["liabilities"] = {"tag": "LiabilitiesAndStockholdersEquity-equity", "unit": unit,
                                                 "end": item["end"], "val": item["val"] - out["instant"]["equity"]["val"]}
    # 영업이익은 매출과 같은 회계연도(end)일 때만 인정(낡은 값 금지)
    rev = out["flow"].get("revenue")
    oi = out["flow"].get("operating_income")
    if oi and not (rev and oi["end"] == rev["end"]):
        out["flow"]["operating_income"] = None
    return out


def fetch_finance_cached(cik, cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    p = os.path.join(cache_dir, f"{cik}.json")
    if os.path.exists(p) and time.time() - os.path.getmtime(p) < CACHE_TTL:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    data = fetch_finance(cik)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(tmp, p)
    return data
