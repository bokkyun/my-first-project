#!/usr/bin/env python3
"""
미국 기업 실적발표 아카이브(public/data/us-earnings-archive.json) 갱신 스크립트

· 원천: Nasdaq Earnings Calendar API — https://api.nasdaq.com/api/calendar/earnings?date=YYYY-MM-DD
  (날짜별 실적발표 기업: 발표 시점 pre-market/after-hours, EPS 컨센서스, 회계분기, 시가총액)
· api.nasdaq.com 이 막힌 네트워크(Cloudflare Workers 등)에서는 r.jina.ai 리더를 경유한다.
  (샌드박스에서는 api.nasdaq.com 직접 연결이 막혀 있어 자동으로 r.jina.ai 경유)
· 노출 범위: src/data/usStocks.js 의 S&P500·나스닥100 518종목 + 시가총액 $100B 이상
· 나스닥은 약 8주 앞까지만 제공한다(그 이후 날짜는 "No record found").

사용:
    python3 scripts/fetch_us_earnings_archive.py                 # 오늘~+56일 갱신(기존 아카이브에 병합)
    python3 scripts/fetch_us_earnings_archive.py --start 2026-12-01 --end 2027-02-28
    python3 scripts/fetch_us_earnings_archive.py --rebuild --start ... --end ...   # 기존 내용 비우고 새로
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UNIVERSE_JS = os.path.join(ROOT, 'src', 'data', 'usStocks.js')
OUT = os.path.join(ROOT, 'public', 'data', 'us-earnings-archive.json')
BIG_CAP = 100e9
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'


def load_universe():
    src = open(UNIVERSE_JS, encoding='utf-8').read()
    return {s.replace('.', '-') for s in re.findall(r'\["([A-Z0-9\-.]+)"', src)}


def norm(sym):
    return str(sym or '').strip().upper().replace('.', '-')


def money(raw):
    s = re.sub(r'[^0-9.]', '', str(raw or ''))
    return float(s) if s else 0.0


def number(raw):
    s = re.sub(r'[^0-9.\-]', '', str(raw or ''))
    if not s or s in ('-', '.'):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def timing(raw):
    s = str(raw or '').lower()
    if 'pre-market' in s or 'premarket' in s:
        return 'BMO'
    if 'after-hours' in s or 'afterhours' in s or 'post-market' in s:
        return 'AMC'
    return None


def fetch_nasdaq_day(date):
    direct = f'https://api.nasdaq.com/api/calendar/earnings?date={date}'
    try:
        req = urllib.request.Request(direct, headers={
            'User-Agent': UA, 'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9', 'Origin': 'https://www.nasdaq.com',
            'Referer': 'https://www.nasdaq.com/',
        })
        t = urllib.request.urlopen(req, timeout=20).read().decode('utf-8', 'ignore')
        return json.loads(t)['data'].get('rows') or []
    except Exception:
        pass
    # r.jina.ai 경유
    for attempt in range(2):
        try:
            req = urllib.request.Request('https://r.jina.ai/' + direct, headers={'User-Agent': 'Mozilla/5.0'})
            t = urllib.request.urlopen(req, timeout=60).read().decode('utf-8', 'ignore')
            i = t.find('{"data"')
            if i < 0:
                time.sleep(5)
                continue
            return json.loads(t[i:])['data'].get('rows') or []
        except Exception as e:
            print(f'  {date} 재시도({e})', file=sys.stderr, flush=True)
            time.sleep(5)
    return []


def map_row(row, date, universe):
    sym = norm(row.get('symbol'))
    cap = money(row.get('marketCap'))
    if not sym or (sym not in universe and cap < BIG_CAP):
        return None
    return {
        'date': date, 'symbol': sym, 'name': str(row.get('name') or sym).strip(),
        'time': timing(row.get('time')),
        'epsForecast': number(row.get('epsForecast')),
        'epsForecastRaw': str(row.get('epsForecast')).strip() if row.get('epsForecast') else None,
        'fiscalQuarterEnding': str(row.get('fiscalQuarterEnding') or '').strip() or None,
        'marketCapUsd': cap or None,
        'epsActual': number(row.get('eps')), 'epsActualRaw': str(row.get('eps')).strip() if row.get('eps') else None,
        'surprisePct': number(row.get('surprise')),
        'lastYearEPS': number(row.get('lastYearEPS')),
        'lastYearEPSRaw': str(row.get('lastYearEPS')).strip() if row.get('lastYearEPS') else None,
        'lastYearReportDate': str(row.get('lastYearRptDt')).strip() if row.get('lastYearRptDt') else None,
        'noOfEsts': int(row['noOfEsts']) if str(row.get('noOfEsts') or '').strip().isdigit() else None,
        'source': 'nasdaq',
    }


def main():
    ap = argparse.ArgumentParser()
    today = dt.date.today()
    ap.add_argument('--start', default=(today - dt.timedelta(days=3)).isoformat())
    ap.add_argument('--end', default=(today + dt.timedelta(days=56)).isoformat())
    ap.add_argument('--out', default=OUT)
    ap.add_argument('--rebuild', action='store_true', help='기존 아카이브를 비우고 새로 만든다')
    ap.add_argument('--sleep', type=float, default=3.6, help='r.jina.ai 요청 간 간격(초)')
    args = ap.parse_args()

    universe = load_universe()
    existing = []
    if not args.rebuild and os.path.exists(args.out):
        try:
            existing = json.load(open(args.out, encoding='utf-8')).get('events', [])
        except Exception:
            existing = []
    by_id = {f"{e['date']}|{e['symbol']}": e for e in existing if e.get('date') and e.get('symbol')}

    start = dt.date.fromisoformat(args.start)
    end = dt.date.fromisoformat(args.end)
    d = start
    fetched = 0
    while d <= end:
        if d.weekday() < 5:
            rows = fetch_nasdaq_day(d.isoformat())
            got = 0
            for r in rows:
                ev = map_row(r, d.isoformat(), universe)
                if ev:
                    by_id[f"{ev['date']}|{ev['symbol']}"] = ev
                    got += 1
            print(f'{d.isoformat()} rows={len(rows)} kept={got}', flush=True)
            fetched += 1
            time.sleep(args.sleep)
        d += dt.timedelta(days=1)

    events = sorted(by_id.values(), key=lambda e: (e['date'], e['symbol']))
    months = sorted({e['date'][:7] for e in events})
    out = {
        'note': '미국 실적발표 아카이브 — Nasdaq Earnings Calendar(api.nasdaq.com/api/calendar/earnings) 응답 스냅샷. '
                'S&P500·나스닥100 518종목 + 시가총액 $100B 이상만. 나스닥은 약 8주 앞까지만 제공',
        'source': 'nasdaq',
        'generatedAt': today.isoformat(),
        'months': months,
        'count': len(events),
        'events': events,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    json.dump(out, open(args.out, 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'written {args.out}: {len(events)} events, months={months} (fetched {fetched} days)')


if __name__ == '__main__':
    main()
