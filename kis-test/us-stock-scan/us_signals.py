"""기술적 시그널 11종 — kis-test/scanner.py 의 SIGNAL_DEFS·calc_*·detect_signals 를 그대로 복사.
scanner.py 를 import 하면 Supabase 환경변수가 없을 때 sys.exit(1) 하므로 지표 부분만 떼어 왔다. 로직은 바꾸지 않았다."""
import numpy as np
import pandas as pd

SIGNAL_DEFS = {
    "MACD_GOLDEN_CROSS":     {"category": "추세",   "name": "MACD 골든크로스"},
    "MA_GOLDEN_CROSS":       {"category": "추세",   "name": "이동평균 골든크로스"},
    "PRICE_ABOVE_MA20":      {"category": "추세",   "name": "20일선 돌파"},
    "MA_ALIGNMENT":          {"category": "추세",   "name": "이동평균 정배열"},
    "RSI_OVERSOLD_EXIT":     {"category": "모멘텀", "name": "RSI 과매도 탈출"},
    "RSI_50_CROSS":          {"category": "모멘텀", "name": "RSI 50선 돌파"},
    "STOCH_GOLDEN_CROSS":    {"category": "모멘텀", "name": "스토캐스틱 골든크로스"},
    "CCI_MINUS100_CROSS":    {"category": "모멘텀", "name": "CCI -100선 돌파"},
    "BOLL_LOWER_BOUNCE":     {"category": "볼린저", "name": "볼린저 하단 반등"},
    "BOLL_SQUEEZE_BREAKOUT": {"category": "볼린저", "name": "볼린저 밴드 상향 돌파"},
    "BOLL_MIDLINE_RECOVERY": {"category": "볼린저", "name": "볼린저 중심선 회복"},
}

# ──────────────────────────────────────────────
# 지표 계산 함수
# ──────────────────────────────────────────────

def calc_rsi(close: pd.Series, period: int = 14) -> pd.Series:
    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(com=period - 1, min_periods=period).mean()
    avg_loss = loss.ewm(com=period - 1, min_periods=period).mean()
    rs = avg_gain / avg_loss.replace(0, float("nan"))
    return 100 - (100 / (1 + rs))


def calc_stoch(df: pd.DataFrame, k: int = 14, d: int = 3):
    low_min = df["Low"].rolling(k).min()
    high_max = df["High"].rolling(k).max()
    denom = (high_max - low_min).replace(0, float("nan"))
    pct_k = 100 * (df["Close"] - low_min) / denom
    pct_d = pct_k.rolling(d).mean()
    return pct_k, pct_d


def calc_cci(df: pd.DataFrame, period: int = 20) -> pd.Series:
    tp = (df["High"] + df["Low"] + df["Close"]) / 3
    ma = tp.rolling(period).mean()
    mad = tp.rolling(period).apply(lambda x: np.mean(np.abs(x - x.mean())), raw=True)
    return (tp - ma) / (0.015 * mad.replace(0, float("nan")))


# ──────────────────────────────────────────────
# 신호 감지
# ──────────────────────────────────────────────

def detect_signals(df: pd.DataFrame, target_dates: set) -> list:
    """
    df(OHLCV)에서 target_dates 에 해당하는 날 발생한 신호를 반환.
    반환값: [{"date": "YYYY-MM-DD", "signal_type": str}, ...]
    """
    if len(df) < 60:
        return []

    close = df["Close"]

    # ── 추세 ──────────────────────────────────
    ema12 = close.ewm(span=12, adjust=False).mean()
    ema26 = close.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    macd_sig = macd.ewm(span=9, adjust=False).mean()

    ma5  = close.rolling(5).mean()
    ma20 = close.rolling(20).mean()
    ma60 = close.rolling(60).mean()

    series_map = {
        "MACD_GOLDEN_CROSS":  (macd.shift(1) < macd_sig.shift(1)) & (macd >= macd_sig),
        "MA_GOLDEN_CROSS":    (ma5.shift(1) < ma20.shift(1)) & (ma5 >= ma20),
        "PRICE_ABOVE_MA20":   (close.shift(1) < ma20.shift(1)) & (close >= ma20),
        # 전일까지 정배열 아니었다가 당일 성립
        "MA_ALIGNMENT":       ~((ma5.shift(1) > ma20.shift(1)) & (ma20.shift(1) > ma60.shift(1)))
                               & (ma5 > ma20) & (ma20 > ma60),
    }

    # ── 모멘텀 ────────────────────────────────
    rsi = calc_rsi(close)
    pk, pd_ = calc_stoch(df)
    cci = calc_cci(df)

    series_map.update({
        "RSI_OVERSOLD_EXIT":  (rsi.shift(1) <= 30) & (rsi > 30),
        "RSI_50_CROSS":       (rsi.shift(1) < 50) & (rsi >= 50),
        # 스토캐스틱 골든크로스 — 과매수(80↑) 구간 제외
        "STOCH_GOLDEN_CROSS": (pk.shift(1) < pd_.shift(1)) & (pk >= pd_) & (pk < 80),
        "CCI_MINUS100_CROSS": (cci.shift(1) < -100) & (cci >= -100),
    })

    # ── 볼린저 밴드 ───────────────────────────
    boll_mid = close.rolling(20).mean()
    boll_std = close.rolling(20).std()
    boll_upper = boll_mid + 2 * boll_std
    boll_lower = boll_mid - 2 * boll_std
    bw = (boll_upper - boll_lower) / boll_mid.replace(0, float("nan"))
    bw_min20 = bw.rolling(20).min()

    series_map.update({
        "BOLL_LOWER_BOUNCE":     (close.shift(1) <= boll_lower.shift(1)) & (close > boll_lower),
        # 밴드 수축(20일 최소치 근처) 상태에서 상단 돌파
        "BOLL_SQUEEZE_BREAKOUT": (bw.shift(1) < bw_min20.shift(1) * 1.05)
                                  & (close.shift(1) < boll_upper.shift(1)) & (close >= boll_upper),
        "BOLL_MIDLINE_RECOVERY": (close.shift(1) < boll_mid.shift(1)) & (close >= boll_mid),
    })

    results = []
    for signal_type, fired in series_map.items():
        for idx in fired[fired].index:
            date_str = str(idx)[:10]
            if date_str in target_dates:
                results.append({"date": date_str, "signal_type": signal_type})

    return results


# ──────────────────────────────────────────────
# 유틸
