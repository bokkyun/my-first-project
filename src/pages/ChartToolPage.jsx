import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Container,
  Divider,
  Grid,
  IconButton,
  Paper,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SearchIcon from '@mui/icons-material/Search';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import UndoIcon from '@mui/icons-material/Undo';
import BuyGuideCard from '../components/chart/BuyGuideCard';
import CandleChart from '../components/chart/CandleChart';
import WinRateCard from '../components/chart/WinRateCard';
import PublicFooter from '../components/common/PublicFooter';
import LangToggle from '../components/common/LangToggle';
import { useLang } from '../i18n/langContext';
import { withLang } from '../i18n/lang';
import { getKrEnglishName } from '../data/krStockEnglishNames';
import {
  ANALYSIS_BARS,
  BREAKOUT_VOLUME_MIN_RATIO,
  BREAKOUT_VOLUME_PERIOD,
  analyzePriceAction,
  buildTpPlan,
  buildViewGuide,
  evaluateEntryLong,
  formatPrice,
  formatPriceNumber,
  formatRatio,
  formatSignedPrice,
  formatUsd,
  formatVolumeRatio,
  shiftAnalysis,
} from '../utils/priceAction';
import { runWinRateBacktest } from '../utils/backtestWinRate';
import {
  DEFAULT_STOCK_CODE,
  FEATURED_STOCKS,
  fetchChartCandles,
  fetchLatestSignalStocks,
  getStockMeta,
  searchKrByAdrTicker,
  searchKrStocks,
} from '../utils/chartData';
import {
  DEFAULT_CRYPTO_CODE,
  FEATURED_COINS,
  fetchCryptoMarkets,
  getCryptoMeta,
  isCryptoCode,
  searchCryptoMarkets,
} from '../utils/cryptoData';
import {
  DEFAULT_US_CODE,
  FEATURED_US_STOCKS,
  getUsStockMeta,
  isUsTicker,
  normalizeUsTicker,
  searchUsStocks,
} from '../utils/usStocks';

const PERIODS = [
  { value: 60, label: '60봉', labelEn: '60 bars' },
  { value: 120, label: '120봉', labelEn: '120 bars' },
  { value: 200, label: '200봉', labelEn: '200 bars' },
];

const TOOLS = [
  { key: 'select', label: '선택/이동', labelEn: 'Select / Pan', hint: '차트 위에서 크로스헤어로 시가·고가·저가·종가와 거래량을 확인하세요.', hintEn: 'Hover over the chart with the crosshair to check open, high, low, close, and volume.' },
  { key: 'channel', label: '추세 채널', labelEn: 'Trend Channel', hint: '평행 채널의 기준이 될 두 점을 차례로 눌러 주세요. 채널 폭은 캔들 고저에 맞춰 자동으로 그려집니다.', hintEn: 'Click two points that define the parallel channel in order. The channel width is fitted to candle highs and lows automatically.' },
  { key: 'bos', label: '매입 돌파 기준선', labelEn: 'Breakout Line', hint: '매입 돌파 기준선을 표시할 가격 위치를 차트에서 한 번 눌러 주세요.', hintEn: 'Click a price level on the chart to mark the breakout line.' },
  { key: 'zone', label: '매물대/진입 박스', labelEn: 'Supply Zone / Entry Box', hint: '박스를 끌어서 그리거나, 두 점을 차례로 눌러 주세요.', hintEn: 'Drag to draw a box, or click two points in order.' },
  { key: 'fib', label: '피보나치', labelEn: 'Fibonacci', hint: '저점이 될 점 → 고점이 될 점 순서로 두 점을 눌러 주세요. (0 / 0.786 / 1 / 1.272 / 1.414)', hintEn: 'Click the low point, then the high point. (0 / 0.786 / 1 / 1.272 / 1.414)' },
];

const TREND_META = {
  up: { label: '상승 추세', labelEn: 'Uptrend', color: '#f04452' },
  down: { label: '하락 추세', labelEn: 'Downtrend', color: '#3b82f6' },
  range: { label: '박스권', labelEn: 'Range', color: '#64748b' },
};

// 빠른 선택 칩의 🎯·👀 배지도 차트와 같은 기간(ANALYSIS_BARS)으로 백그라운드 분석
const ENTRY_CHIP_CONCURRENCY = 4;

const LEGEND_ITEMS = [
  { color: '#3b82f6', label: '추세 채널 (상단·중심·하단)' },
  { color: '#f59e0b', label: '매입 돌파 기준선 (구조 돌파)' },
  { color: '#a855f7', label: '매수 추천 구간 (돌파 후 진입 구간) · 관심 구간 (돌파 전)' },
  { color: '#f472b6', label: 'FVG(페어 밸류 갭) 불리시(상승) · 금색 테두리 = 눌림목 구간과 겹침' },
  { color: '#22d3ee', label: '🚩 상승 깃발·삼각수렴 (상단 시안 · 하단 주황)' },
  { color: '#34d399', label: '피보나치 목표 (1.272~1.414)' },
  { color: '#f87171', label: '손절가 (추세 이탈)' },
];

// 🎯 1~3차 익절 · 승률 모드 범례 (매수가 청록 · 손절가 빨강 · 1차 익절 초록 · 2차 익절 주황 · 3차 익절 보라)
const TP_LEGEND_ITEMS = [
  { color: '#3b82f6', label: '추세 채널' },
  { color: '#f59e0b', label: '매입 돌파 기준선 (구조 돌파)' },
  { color: '#f472b6', label: 'FVG(페어 밸류 갭) 불리시(상승) · 금색 테두리 = 눌림목 구간과 겹침' },
  { color: '#22d3ee', label: '🚩 상승 깃발·삼각수렴' },
  { color: '#0d9488', label: '매수가 (진입 가격)' },
  { color: '#dc2626', label: '손절가' },
  { color: '#059669', label: '1차 익절 (1.272)' },
  { color: '#ea580c', label: '2차 익절 (1.414)' },
  { color: '#7e22ce', label: '3차 익절 (1.618)' },
  { color: '#16a34a', label: '▲ 매수 시그널 · 도달 배지(1~3차 익절·손절)' },
];

const LEGEND_ITEMS_EN = [
  { color: '#3b82f6', label: 'Trend Channel (upper · mid · lower)' },
  { color: '#f59e0b', label: 'Breakout Line (structure break)' },
  { color: '#a855f7', label: 'Pullback Buy Zone (after breakout) · Watch Zone (before breakout)' },
  { color: '#f472b6', label: 'FVG (Fair Value Gap) bullish · gold border = overlaps pullback zone' },
  { color: '#22d3ee', label: '🚩 Bull flag / pennant (upper cyan · lower orange)' },
  { color: '#34d399', label: 'Fibonacci targets (1.272–1.414)' },
  { color: '#f87171', label: 'Stop Loss (trend exit)' },
];

const TP_LEGEND_ITEMS_EN = [
  { color: '#3b82f6', label: 'Trend Channel' },
  { color: '#f59e0b', label: 'Breakout Line (structure break)' },
  { color: '#f472b6', label: 'FVG (Fair Value Gap) bullish · gold border = overlaps pullback zone' },
  { color: '#22d3ee', label: '🚩 Bull flag / pennant' },
  { color: '#0d9488', label: 'Entry Price' },
  { color: '#dc2626', label: 'Stop Loss' },
  { color: '#059669', label: 'TP1 (1.272)' },
  { color: '#ea580c', label: 'TP2 (1.414)' },
  { color: '#7e22ce', label: 'TP3 (1.618)' },
  { color: '#16a34a', label: '▲ Buy signal · hit badges (TP1–3 / Stop Loss)' },
];

/** 거래량 표기 (KO: 1.2억 / 3,456만 / 12,345 · EN: 1.2B / 3.46M / 12.3K) */
function formatVolume(value, lang = 'ko') {
  if (!Number.isFinite(value)) return '-';
  if (lang === 'en') {
    if (value >= 1000000000) return `${(value / 1000000000).toFixed(1)}B`;
    if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`;
    if (value >= 1000) return `${(value / 1000).toFixed(value >= 100000 ? 0 : 1)}K`;
    return Math.round(value).toLocaleString('en-US');
  }
  if (value >= 100000000) return `${(value / 100000000).toFixed(1)}억`;
  if (value >= 10000) return `${(value / 10000).toFixed(value >= 1000000 ? 0 : 1)}만`;
  return Math.round(value).toLocaleString('ko-KR');
}

/** 차트 데이터 오류 메시지를 현재 언어로 */
function localizeChartError(message, lang = 'ko') {
  const raw = String(message ?? '');
  if (lang !== 'en' || !raw) return message;
  const map = {
    '차트 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.': 'Could not load chart data. Please try again shortly.',
    '종목코드는 숫자 6자리입니다.': 'Stock code must be 6 digits.',
    '업비트 코인 일봉을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.': 'Could not load Upbit daily candles. Check your network connection.',
    '업비트 원화(KRW) 마켓에 없는 코인입니다.': 'This coin is not listed on Upbit KRW markets.',
    '업비트 코인 일봉을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.': 'Could not load Upbit daily candles. Please try again shortly.',
    '코인 마켓 코드가 올바르지 않습니다. (예: KRW-SOL)': 'Invalid coin market code. (e.g. KRW-SOL)',
    '미국 주식 티커가 올바르지 않습니다. (예: AAPL, NVDA)': 'Invalid US ticker. (e.g. AAPL, NVDA)',
    '미국주식 일봉을 불러오지 못했습니다. 네트워크 연결을 확인해 주세요.': 'Could not load US daily candles. Check your network connection.',
    '미국 주식 티커를 찾지 못했습니다. 티커(예: AAPL)를 확인해 주세요.': 'US ticker not found. Check the ticker (e.g. AAPL).',
    '미국주식 일봉을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.': 'Could not load US daily candles. Please try again shortly.',
  };
  return map[raw] || raw;
}

/** 데이터 출처 라벨을 현재 언어로 */
function localizeSourceLabel(data, lang = 'ko') {
  if (!data) return '';
  if (lang !== 'en') return data.sourceLabel || '일봉 데이터';
  const map = {
    '네이버 금융 일봉': 'Naver Finance daily',
    '내장 일봉 데이터(최근)': 'Built-in sample data (recent)',
    '업비트 일봉': 'Upbit daily',
    'Yahoo Finance 일봉': 'Yahoo Finance daily',
  };
  if (data.sourceLabel && map[data.sourceLabel]) return map[data.sourceLabel];
  if (data.source === 'naver') return 'Naver Finance daily';
  if (data.source === 'upbit') return 'Upbit daily';
  if (data.source === 'sample') return 'Built-in sample data';
  return data.sourceLabel || 'Daily candles';
}

const RR_TONES = {
  good: { bg: '#ecfdf5', border: '#a7f3d0', text: '#047857' },
  mid: { bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
  bad: { bg: '#fef2f2', border: '#fecaca', text: '#b91c1c' },
};

/** 지금 가격에 샀을 때의 손익비를 크게, 계획 구간에서 샀을 때를 작게 보여준다 */
function RiskRewardBox({ rr, entry, currency = 'KRW' }) {
  const { lang, t } = useLang();
  const now = rr.current;
  const ok = now?.state === 'ok';
  const tone = RR_TONES[ok && now.ratio1 >= 1.5 ? 'good' : ok && now.ratio1 >= 1 ? 'mid' : 'bad'];
  const zoneName = entry?.confirmed ? t('매수 추천 구간', 'Pullback Buy Zone') : t('관심 구간', 'Watch Zone');
  const unit = currency === 'USD' ? t('달러', 'USD') : t('원', 'KRW');
  return (
    <Box sx={{ p: 1.25, mt: 1, borderRadius: 2, bgcolor: tone.bg, border: `1px solid ${tone.border}` }}>
      <Typography variant="caption" color={tone.text} fontWeight={800} display="block">
        {t(`지금 가격(${formatPrice(now?.entry, currency, lang)}) 기준 손익비`, `Risk/Reward at current price (${formatPrice(now?.entry, currency, lang)})`)}
      </Typography>
      {ok ? (
        <>
          <Typography variant="h6" fontWeight={800} color={tone.text}>{formatRatio(now.ratio1)}</Typography>
          <Typography variant="body2" fontWeight={700} color={tone.text}>
            {t(
              `틀리면 -${formatPrice(now.risk, currency, lang)} / 맞으면 +${formatPrice(now.reward1, currency, lang)}`,
              `If wrong -${formatPrice(now.risk, currency, lang)} / if right +${formatPrice(now.reward1, currency, lang)}`,
            )}
          </Typography>
          {now.ratio1 < 1 ? (
            <Typography variant="caption" color={tone.text} display="block">
              {t('벌 수 있는 돈보다 잃을 수 있는 돈이 더 큽니다.', 'Potential loss is larger than potential gain.')}
            </Typography>
          ) : null}
        </>
      ) : (
        <Typography variant="body2" fontWeight={800} color={tone.text}>
          {now?.state === 'belowStop'
            ? t('이미 손절가 아래라 이 계획은 유효하지 않습니다.', 'Price is already below the stop loss, so this plan is invalid.')
            : t('이미 1차 익절 목표에 도달해 손익비를 계산하지 않습니다.', 'Price has already reached TP1, so R:R is not calculated.')}
        </Typography>
      )}
      <Divider sx={{ my: 0.75 }} />
      <Typography variant="caption" color="text.secondary" display="block">
        {t(
          `${zoneName} 중간값(${formatPrice(rr.entry, currency, lang)})에서 산다면 ${formatRatio(rr.ratio1)} · 2차 익절 목표까지 ${formatRatio(rr.ratio2)}`,
          `At the ${zoneName} midpoint (${formatPrice(rr.entry, currency, lang)}): R:R ${formatRatio(rr.ratio1)} · to TP2 ${formatRatio(rr.ratio2)}`,
        )}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        {t(
          `손익비 = 틀렸을 때 잃는 돈 1${unit}당 맞았을 때 버는 돈 (1주, 수수료·세금 제외)`,
          `R:R = gain per 1 ${unit} risked if wrong (1 share, excl. fees and taxes)`,
        )}
      </Typography>
    </Box>
  );
}

function StatRow({ label, value, sub, color, strong = false }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1.5, py: 0.75 }}>
      <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0, fontWeight: 600 }}>
        {label}
      </Typography>
      <Box sx={{ textAlign: 'right', minWidth: 0 }}>
        <Typography
          variant="body2"
          sx={{ fontWeight: strong ? 800 : 700, color: color || 'text.primary', wordBreak: 'keep-all' }}
        >
          {value}
        </Typography>
        {sub ? (
          <Typography variant="caption" color="text.secondary" display="block">
            {sub}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}

function ChartToolPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const { lang, t } = useLang();
  const [searchParams] = useSearchParams();
  const initial = useMemo(() => {
    const raw = String(searchParams.get('code') || '').trim();
    if (isCryptoCode(raw)) {
      return { mode: 'crypto', stock: getCryptoMeta(raw) };
    }
    // 영문 티커(AAPL, BRK-B, US:AAPL) → 🇺🇸 미국주식 모드
    if (isUsTicker(raw)) {
      return { mode: 'us', stock: getUsStockMeta(raw) };
    }
    const code = raw || DEFAULT_STOCK_CODE;
    const meta = getStockMeta(code);
    return { mode: 'stock', stock: meta.code ? meta : getStockMeta(DEFAULT_STOCK_CODE) };
  }, [searchParams]);

  const [mode, setMode] = useState(initial.mode); // 'stock' | 'crypto' | 'us'
  const [stock, setStock] = useState(initial.stock);
  const [cryptoMarkets, setCryptoMarkets] = useState(null);
  // 통화: 미국주식은 달러(USD), 국내주식·코인은 원(KRW)
  const currency = mode === 'us' ? 'USD' : 'KRW';
  const fmtMoney = (v) => formatPrice(v, currency, lang);
  // 탭을 오갈 때 마지막으로 보던 주식·코인·미국주식을 기억
  const lastStockRef = useRef(initial.mode === 'stock' ? initial.stock : getStockMeta(DEFAULT_STOCK_CODE));
  const lastCoinRef = useRef(initial.mode === 'crypto' ? initial.stock : getCryptoMeta(DEFAULT_CRYPTO_CODE));
  const lastUsRef = useRef(initial.mode === 'us' ? initial.stock : getUsStockMeta(DEFAULT_US_CODE));
  /** 영어 모드에선 내장 영문 이름이 있는 종목(대표 코인·미국주식)을 영문으로 보여준다 */
  const stockLabel = useCallback((s) => {
    if (!s) return '';
    if (lang === 'en') {
      const en = s.englishName || (/^\d{6}$/.test(String(s.code || '')) ? getKrEnglishName(s.code) : '');
      if (en) return en;
    }
    return s.name || s.code || '';
  }, [lang]);
  const marketLabel = useCallback((market) => {
    if (!market) return '';
    if (lang === 'en') {
      if (market === '업비트') return 'Upbit';
      if (market === 'S&P500·나스닥100') return 'S&P 500 · Nasdaq 100';
      if (market === '미국주식') return 'US Stocks';
    }
    return market;
  }, [lang]);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(120);
  const [tool, setTool] = useState('select');
  const [drawings, setDrawings] = useState([]);
  const [showAuto, setShowAuto] = useState(true);
  const [showTp, setShowTp] = useState(true); // 🎯 TP1~3 타점·과거 승률 대시보드 (기본 ON)
  const [analysisNonce, setAnalysisNonce] = useState(0);

  const [loadState, setLoadState] = useState({ code: null, data: null, error: null });
  const [retryKey, setRetryKey] = useState(0);
  const loading = loadState.code !== stock.code;
  const data = loading ? null : loadState.data;
  const error = loading ? null : loadState.error;

  const [signalInfo, setSignalInfo] = useState({ date: null, stocks: [] });
  const [entryMap, setEntryMap] = useState({}); // code → { inEntryZone, qualifies, rr1, ... }
  const [entryFilter, setEntryFilter] = useState(false);
  const [notice, setNotice] = useState('');
  const drawingIdRef = useRef(1);

  // 최근 거래일 KIS 시그널 상위 종목 (주식 모드 빠른 선택 칩에 추가)
  useEffect(() => {
    if (mode !== 'stock') return undefined;
    let active = true;
    fetchLatestSignalStocks(15)
      .then((info) => {
        if (active) setSignalInfo(info || { date: null, stocks: [] });
      })
      .catch(() => {
        /* 시그널을 못 불러와도 기본 종목 칩으로 동작 */
      });
    return () => {
      active = false;
    };
  }, [mode]);

  // 코인 모드: 업비트 원화 마켓 전체 목록을 불러와 검색에 연결 (실패해도 대표 코인 칩은 그대로 동작)
  useEffect(() => {
    if (mode !== 'crypto') return undefined;
    let active = true;
    fetchCryptoMarkets()
      .then((list) => {
        if (!active) return;
        setCryptoMarkets(list);
        const lastCoin = lastCoinRef.current;
        if (isCryptoCode(lastCoin.code)) {
          const freshLast = getCryptoMeta(lastCoin.code, list);
          if (freshLast) lastCoinRef.current = freshLast;
        }
        setStock((prev) => {
          if (!isCryptoCode(prev.code)) return prev;
          const fresh = getCryptoMeta(prev.code, list);
          return fresh && (fresh.name !== prev.name || fresh.englishName !== prev.englishName) ? fresh : prev;
        });
      })
      .catch(() => {
        /* 목록을 못 불러와도 대표 코인으로 동작 */
      });
    return () => {
      active = false;
    };
  }, [mode]);

  // 빠른 선택 칩 전체 코드 (주식: 대표 종목 + 최근 KIS 시그널 종목 / 코인: 대표 코인)
  const stockChipCodes = useMemo(() => {
    const codes = [];
    for (const s of FEATURED_STOCKS) codes.push(s.code);
    for (const s of signalInfo.stocks || []) {
      if (s.code && !codes.includes(s.code)) codes.push(s.code);
    }
    return codes;
  }, [signalInfo]);
  const cryptoChipCodes = useMemo(() => FEATURED_COINS.map((c) => c.code), []);
  const usChipCodes = useMemo(() => FEATURED_US_STOCKS.map((s) => s.code), []);
  const chipCodes = mode === 'crypto' ? cryptoChipCodes : mode === 'us' ? usChipCodes : stockChipCodes;

  // 백그라운드에서 /api/chart 를 병렬 호출해 현재가가 Entry Long 박스 안인지 판별 → 🎯 배지/필터 갱신
  useEffect(() => {
    let active = true;
    const codes = chipCodes;
    if (codes.length === 0) return undefined;
    let cursor = 0;
    const concurrency = mode === 'crypto' ? 3 : ENTRY_CHIP_CONCURRENCY;

    const runOne = async (code) => {
      let ev = { hasEntry: false, inEntryZone: false, inWatchZone: false, qualifies: false, rr1: null, rr2: null, bullFlag: null };
      try {
        const res = await fetchChartCandles(code);
        const candles = (res?.candles || []).slice(-ANALYSIS_BARS);
        const analysis = candles.length >= 20 ? analyzePriceAction(candles, { currency }) : null;
        ev = { ...evaluateEntryLong(analysis), bullFlag: analysis?.bullFlag || null };
      } catch {
        /* 개별 종목 실패는 배지 없음으로 두고 계속 */
      }
      if (active) setEntryMap((prev) => ({ ...prev, [code]: ev }));
    };

    const worker = async () => {
      while (cursor < codes.length && active) {
        const code = codes[cursor];
        cursor += 1;
        await runOne(code);
      }
    };

    Promise.all(
      Array.from({ length: Math.min(concurrency, codes.length) }, () => worker()),
    );
    return () => {
      active = false;
    };
  }, [chipCodes, mode, currency]);

  // 종목 변경 → 일봉 다시 불러오기 (불러오는 중 여부는 loadState.code 와 stock.code 비교로 판단)
  useEffect(() => {
    let active = true;
    const code = stock.code;
    fetchChartCandles(code)
      .then((res) => {
        if (active) setLoadState({ code, data: res, error: null });
      })
      .catch((e) => {
        if (active) setLoadState({ code, data: null, error: e?.message || '차트 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' });
      });
    return () => {
      active = false;
    };
  }, [stock.code, retryKey]);

  // 주소창에 종목코드 반영
  useEffect(() => {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('code') !== stock.code) {
        url.searchParams.set('code', stock.code);
        window.history.replaceState({}, '', url.toString());
      }
    } catch {
      /* ignore */
    }
  }, [stock.code]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = window.setTimeout(() => setNotice(''), 2600);
    return () => window.clearTimeout(id);
  }, [notice]);

  const visibleCandles = useMemo(() => {
    if (!data?.candles?.length) return [];
    return data.candles.slice(-period);
  }, [data, period]);

  // 분석은 항상 최근 ANALYSIS_BARS봉으로 하고, 60·120·200봉 버튼은 보이는 범위만 바꾼다
  const baseAnalysis = useMemo(() => {
    const candles = (data?.candles || []).slice(-ANALYSIS_BARS);
    // analysisNonce 는 '자동 분석 다시 적용' 시 재계산을 트리거
    return candles.length > 0 && analysisNonce >= 0
      ? { result: analyzePriceAction(candles, { currency, lang }), bars: candles.length }
      : null;
  }, [data, analysisNonce, currency, lang]);

  const analysis = useMemo(
    () => (baseAnalysis ? shiftAnalysis(baseAnalysis.result, visibleCandles.length - baseAnalysis.bars) : null),
    [baseAnalysis, visibleCandles.length],
  );

  // 현재 종목의 진입 기준에 맞춘 ENTRY · SL · TP1 · TP2 · TP3 수평 타점
  const tpPlan = useMemo(() => buildTpPlan(baseAnalysis?.result || null), [baseAnalysis]);

  // 과거 일봉 캔들 기반 승률 백테스트 (조회된 일봉 전체 · 실제 캔들만 사용)
  const backtest = useMemo(
    () => (data?.candles?.length ? runWinRateBacktest(data.candles, { currency }) : null),
    [data, currency],
  );

  // 화면에 보이는 봉 기준으로 옮긴 과거 시그널 (BUY 화살표·도달 배지용)
  const visibleSignals = useMemo(() => {
    if (!backtest?.signals?.length || !data?.candles?.length || !visibleCandles.length) return [];
    const offset = data.candles.length - visibleCandles.length;
    const shift = (idx) => (idx == null ? null : idx - offset);
    return backtest.signals
      .filter((s) => s.index - offset >= 0)
      .map((s) => ({
        ...s,
        index: s.index - offset,
        tp1Index: shift(s.tp1Index),
        tp2Index: shift(s.tp2Index),
        tp3Index: shift(s.tp3Index),
        slIndex: shift(s.slIndex),
      }));
  }, [backtest, data, visibleCandles.length]);

  const searchResults = useMemo(
    () => (mode === 'crypto'
      ? searchCryptoMarkets(query, 10, cryptoMarkets)
      : mode === 'us'
        // 미국 탭에서 SKHY 같은 한국 기업 ADR 티커를 치면 서울 종목도 함께 보여 준다
        ? [...searchKrByAdrTicker(query), ...searchUsStocks(query, 10)].slice(0, 10)
        : searchKrStocks(query, 10)),
    [mode, query, cryptoMarkets],
  );

  const selectStock = useCallback((next) => {
    if (!next?.code) return;
    const nextCode = String(next.code);
    if (isCryptoCode(nextCode)) {
      const meta = getCryptoMeta(nextCode, cryptoMarkets);
      if (!meta) return;
      lastCoinRef.current = meta;
      setMode('crypto');
      setStock(meta);
    } else if (isUsTicker(nextCode)) {
      const meta = getUsStockMeta(nextCode);
      if (!meta) return;
      lastUsRef.current = meta;
      setMode('us');
      setStock(meta);
    } else {
      const meta = getStockMeta(nextCode);
      lastStockRef.current = meta;
      setMode('stock');
      setStock(meta);
    }
    setDrawings([]);
    setTool('select');
    setQuery('');
  }, [cryptoMarkets]);

  // '📈 국내 주식' ↔ '🪙 코인 (업비트)' 전환
  const handleModeChange = useCallback((nextMode) => {
    if (!nextMode || nextMode === mode) return;
    if (nextMode === 'crypto') {
      setStock(lastCoinRef.current);
    } else if (nextMode === 'us') {
      setStock(lastUsRef.current);
    } else {
      setStock(lastStockRef.current);
    }
    setMode(nextMode);
    setDrawings([]);
    setTool('select');
    setQuery('');
    setEntryFilter(false);
  }, [mode]);

  const handlePeriod = useCallback((nextPeriod) => {
    setPeriod(nextPeriod);
    setDrawings([]);
  }, []);

  const handleAddDrawing = useCallback((drawing) => {
    drawingIdRef.current += 1;
    setDrawings((prev) => [...prev, { ...drawing, id: drawingIdRef.current }]);
  }, []);

  const handleUndo = useCallback(() => {
    setDrawings((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setDrawings([]);
  }, []);

  const handleReapplyAuto = useCallback(() => {
    setDrawings([]);
    setShowAuto(true);
    setTool('select');
    setAnalysisNonce((v) => v + 1);
    setNotice(t('자동 분석을 다시 적용했습니다.', 'Automatic analysis re-applied.'));
  }, [t]);

  const quickChips = useMemo(() => {
    if (mode === 'crypto') {
      return FEATURED_COINS.map((c) => ({ ...c, featured: true, entry: entryMap[c.code] || null }));
    }
    if (mode === 'us') {
      return FEATURED_US_STOCKS.map((s) => ({ ...s, featured: true, entry: entryMap[s.code] || null }));
    }
    const list = FEATURED_STOCKS.map((s) => ({ ...s, featured: true }));
    for (const s of signalInfo.stocks || []) {
      if (!list.some((x) => x.code === s.code)) list.push({ ...s, featured: false });
    }
    return list.map((s) => ({ ...s, entry: entryMap[s.code] || null }));
  }, [mode, signalInfo, entryMap]);

  const entryChipCount = useMemo(
    () => quickChips.filter((s) => s.entry?.inEntryZone || s.entry?.inWatchZone).length,
    [quickChips],
  );
  const visibleChips = entryFilter
    ? quickChips.filter((s) => s.entry?.inEntryZone || s.entry?.inWatchZone)
    : quickChips;
  const entryProgress = useMemo(() => {
    const total = chipCodes.length;
    const done = chipCodes.filter((c) => entryMap[c]).length;
    return { done, total };
  }, [chipCodes, entryMap]);
  const entryProgressing = entryProgress.total > 0 && entryProgress.done < entryProgress.total;

  const lastCandle = visibleCandles.length > 0 ? visibleCandles[visibleCandles.length - 1] : null;
  const prevCandle = visibleCandles.length > 1 ? visibleCandles[visibleCandles.length - 2] : null;
  const changeAmount = lastCandle && prevCandle ? lastCandle.close - prevCandle.close : 0;
  const changePct = lastCandle && prevCandle && prevCandle.close > 0
    ? (changeAmount / prevCandle.close) * 100
    : 0;
  const isUp = changeAmount >= 0;
  const priceColor = isUp ? '#f04452' : '#3b82f6';

  const trendMeta = {
    ...(TREND_META[analysis?.trend] || TREND_META.range),
    label: analysis?.trendLabel || (lang === 'en' ? (TREND_META[analysis?.trend] || TREND_META.range).labelEn : (TREND_META[analysis?.trend] || TREND_META.range).label),
  };
  const rr = analysis?.riskReward || null;
  const fvgs = useMemo(() => (Array.isArray(analysis?.fvgs) ? analysis.fvgs : []), [analysis]);
  const entryEval = useMemo(() => evaluateEntryLong(analysis), [analysis]);
  const activeToolRaw = TOOLS.find((item) => item.key === tool) || TOOLS[0];
  const activeTool = {
    ...activeToolRaw,
    label: lang === 'en' ? activeToolRaw.labelEn : activeToolRaw.label,
    hint: lang === 'en' ? activeToolRaw.hintEn : activeToolRaw.hint,
  };
  const legendItems = lang === 'en' ? (showTp ? TP_LEGEND_ITEMS_EN : LEGEND_ITEMS_EN) : (showTp ? TP_LEGEND_ITEMS : LEGEND_ITEMS);

  const signalDateLabel = signalInfo.date ? signalInfo.date.slice(5).replace('-', '/') : '';
  const viewGuide = analysis ? buildViewGuide(analysis, lang) : '';

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '100vh', bgcolor: '#f1f5f9' }}>
      {/* 헤더 */}
      <Box sx={{ bgcolor: 'white', boxShadow: '0 1px 4px rgba(15, 23, 42, 0.08)', py: 1.25, position: 'sticky', top: 0, zIndex: 10 }}>
        <Container maxWidth="lg">
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box
              component={Link}
              to="/"
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, textDecoration: 'none', flexShrink: 0 }}
            >
              <CalendarMonthIcon sx={{ color: 'primary.main', fontSize: 26 }} />
              <Typography variant="h6" fontWeight={800} color="primary.main" sx={{ letterSpacing: '-0.02em' }}>
                MoneyCal
              </Typography>
            </Box>
            <Chip
              label={t('매입 돌파 · 피보나치 차트 분석', 'Breakout · Fibonacci Chart Analysis')}
              size="small"
              sx={{ bgcolor: '#e0f2fe', color: '#0369a1', fontWeight: 800, display: { xs: 'none', sm: 'inline-flex' } }}
            />
            <Box sx={{ flex: 1 }} />
            <LangToggle />
            <Button component={Link} to={withLang('/', lang)} size="small" variant="outlined" sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', flexShrink: 0 }}>
              {t('달력으로', 'Calendar')}
            </Button>
          </Box>
        </Container>
      </Box>

      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 }, flex: 1 }}>
        <Box sx={{ mb: 2 }}>
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.15rem', md: '1.5rem' }, mb: 0.25 }}>
            {t('프라이스 액션 차트 분석', 'Price Action Chart Analysis')}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t(
              '추세 채널 · 매입 돌파 기준선 · 되돌림 매수 추천 구간 · FVG(페어 밸류 갭) · 🚩 상승 깃발·삼각수렴 · 피보나치 목표가 · 🎯 1~3차 익절과 과거 승률을 자동으로 표시하고, 직접 그릴 수도 있어요.',
              'Automatically plots the trend channel, breakout line, pullback buy zone, FVG (Fair Value Gap), 🚩 bull flag / pennant, Fibonacci targets, and 🎯 TP1–3 with historical win rate — and you can draw on the chart too.',
            )}
          </Typography>
        </Box>

        {/* 한눈에 보는 매수 가이드 (쉬운 한국어 요약) */}
        <BuyGuideCard stock={stock} analysis={analysis} entryEval={entryEval} />

        {/* 종목 검색 + 빠른 선택 */}
        <Paper elevation={0} sx={{ p: { xs: 1.5, md: 2 }, borderRadius: 3, mb: 2, border: '1px solid #e2e8f0', bgcolor: 'white' }}>
          {/* 국내 주식 ↔ 코인 (업비트) 전환 탭 */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1.25 }}>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={mode}
              onChange={(_, value) => handleModeChange(value)}
              aria-label={t('자산 종류 선택', 'Select asset type')}
              sx={{
                '& .MuiToggleButton-root': {
                  px: { xs: 1.1, sm: 1.6 },
                  py: 0.55,
                  fontWeight: 800,
                  fontSize: { xs: '0.78rem', sm: '0.86rem' },
                  textTransform: 'none',
                  borderColor: '#cbd5e1',
                  color: '#475569',
                },
                '& .MuiToggleButton-root.Mui-selected': {
                  bgcolor: 'primary.main',
                  color: '#fff',
                  borderColor: 'primary.main',
                  '&:hover': { bgcolor: 'primary.dark' },
                },
              }}
            >
              <ToggleButton value="stock">{t('📈 국내 주식', '📈 KR Stocks')}</ToggleButton>
              <ToggleButton value="crypto">{t('🪙 코인 (업비트)', '🪙 Crypto (Upbit)')}</ToggleButton>
              <ToggleButton value="us">{t('🇺🇸 미국주식', '🇺🇸 US Stocks')}</ToggleButton>
            </ToggleButtonGroup>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, wordBreak: 'keep-all' }}>
              {mode === 'crypto'
                ? t('업비트 원화(KRW) 마켓 전체 · 일봉 최대 400봉 · 5분 캐시', 'All Upbit KRW markets · up to 400 daily candles · 5-min cache')
                : mode === 'us'
                  ? t('야후 파이낸스 일봉 · S&P500·나스닥100 518종목 · 2년 치', 'Yahoo Finance daily · 518 S&P 500 / Nasdaq 100 tickers · 2 years')
                  : t('네이버 금융 일봉 · KOSPI·KOSDAQ', 'Naver Finance daily · KOSPI / KOSDAQ')}
            </Typography>
          </Box>

          <Grid container spacing={1.5} alignItems="center">
            <Grid size={{ xs: 12, md: 5 }}>
              <Autocomplete
                freeSolo
                autoHighlight
                options={searchResults}
                filterOptions={(x) => x}
                value={null}
                inputValue={query}
                onInputChange={(_, value) => setQuery(value)}
                blurOnSelect
                clearOnBlur={false}
                getOptionLabel={(option) => (typeof option === 'string' ? option : `${stockLabel(option)} (${option.code})`)}
                onChange={(_, value) => {
                  if (value && typeof value === 'object') {
                    selectStock(value);
                    return;
                  }
                  if (typeof value === 'string' && value.trim()) {
                    if (mode === 'crypto' || mode === 'us') {
                      if (searchResults.length > 0) {
                        selectStock(searchResults[0]);
                      } else if (mode === 'us') {
                        const ticker = normalizeUsTicker(value);
                        if (ticker) selectStock(getUsStockMeta(ticker));
                      }
                      return;
                    }
                    const digits = value.replace(/[^0-9]/g, '');
                    if (digits.length === 6) {
                      selectStock(getStockMeta(digits));
                    } else if (searchResults.length > 0) {
                      selectStock(searchResults[0]);
                    }
                  }
                }}
                noOptionsText={mode === 'crypto'
                  ? t('검색 결과가 없습니다. 코인명이나 티커(예: 솔라나, SOL)를 입력해 보세요.', 'No results. Try a coin name or ticker (e.g. Solana, SOL).')
                  : mode === 'us'
                    ? t('검색 결과가 없습니다. 티커(예: AAPL)나 회사명(예: Apple, Eli Lilly)을 입력해 보세요.', 'No results. Try a ticker (e.g. AAPL) or company name (e.g. Apple, Eli Lilly).')
                    : t('검색 결과가 없습니다. 종목명, 6자리 종목코드, 미국 ADR 티커(예: SKHY)를 입력해 보세요.', 'No results. Try a company name, a 6-digit code, or a US ADR ticker (e.g. SKHY).')}
                renderOption={(props, option) => {
                  const { key, ...rest } = props;
                  return (
                    <Box component="li" key={`${option.code}-${key}`} {...rest} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                      <Typography variant="body2" fontWeight={700}>{stockLabel(option)}</Typography>
                      <Typography variant="caption" color="text.secondary">{option.code} · {marketLabel(option.market)}{option.adr ? ` · ${t('미국 ADR', 'US ADR')} ${option.adr}` : ''}</Typography>
                    </Box>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder={mode === 'crypto'
                      ? t('코인명·티커 검색 (예: 솔라나, SOL, KRW-SOL)', 'Search coin or ticker (e.g. Solana, SOL, KRW-SOL)')
                      : mode === 'us'
                        ? t('미국 티커·회사명 검색 (예: AAPL, Apple, Eli Lilly)', 'Search US ticker or company (e.g. AAPL, Apple, Eli Lilly)')
                        : t('종목명·종목코드·티커 검색 (예: 삼성전자, 005930, SKHY)', 'Search name, code, or ticker (e.g. Samsung, 005930, SKHY)')}
                    size="small"
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: (
                        <Box sx={{ pl: 0.5, display: 'flex', alignItems: 'center' }}>
                          <SearchIcon sx={{ fontSize: 19, color: 'text.secondary' }} />
                        </Box>
                      ),
                    }}
                  />
                )}
              />
            </Grid>
            <Grid size={{ xs: 12, md: 7 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: { xs: 'nowrap', md: 'wrap' }, overflowX: { xs: 'auto', md: 'visible' }, pb: 0.25, WebkitOverflowScrolling: 'touch' }}>
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, fontWeight: 700, mr: 0.25 }}>
                  {t('빠른 선택', 'Quick picks')}
                </Typography>
                <Chip
                  label={t(`구간 안 ${mode === 'crypto' ? '코인' : '종목'}만${entryChipCount ? ` ${entryChipCount}` : ''}`, `In zone only${entryChipCount ? ` ${entryChipCount}` : ''}`)}
                  size="small"
                  onClick={() => setEntryFilter((v) => !v)}
                  aria-pressed={entryFilter}
                  variant={entryFilter ? 'filled' : 'outlined'}
                  sx={{
                    flexShrink: 0,
                    fontWeight: 800,
                    ...(entryFilter
                      ? { bgcolor: '#7e22ce', color: '#fff', borderColor: '#7e22ce', '&:hover': { bgcolor: '#6b21a8' } }
                      : { borderColor: '#c084fc', color: '#7e22ce', bgcolor: '#faf5ff', '&:hover': { bgcolor: '#f3e8ff' } }),
                  }}
                />
                {visibleChips.map((s) => {
                  const selected = s.code === stock.code;
                  const inEntry = Boolean(s.entry?.inEntryZone);
                  const inWatch = Boolean(s.entry?.inWatchZone);
                  const bullFlag = s.entry?.bullFlag || null;
                  const label = `${inEntry ? '🎯 ' : inWatch ? '👀 ' : ''}${bullFlag ? '🚩 ' : ''}${stockLabel(s)}${s.signalCount ? ` ${s.signalCount}` : ''}`;
                  const chipTitle = [
                    inEntry ? t('돌파 확인 후 매수 추천 구간 안', 'Inside the buy zone after breakout confirmation') : '',
                    inWatch ? t('아직 돌파 전 · 관심 구간 안 (진입 신호 아님)', 'Before breakout · inside watch zone (not an entry signal)') : '',
                    bullFlag ? t(
                      `상승 깃발·삼각수렴 패턴 (${bullFlag.status === 'breakout' ? '돌파' : '수렴 중'} · 깃대 +${bullFlag.poleGainPct}%)`,
                      `Bull flag / pennant pattern (${bullFlag.status === 'breakout' ? 'breakout' : 'forming'} · pole +${bullFlag.poleGainPct}%)`,
                    ) : '',
                  ].filter(Boolean).join(' · ');
                  return (
                    <Chip
                      key={s.code}
                      label={label}
                      size="small"
                      onClick={() => selectStock(s)}
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      title={chipTitle || undefined}
                      sx={{
                        flexShrink: 0,
                        fontWeight: selected || inEntry || bullFlag ? 800 : 600,
                        ...(inEntry && !selected
                          ? { borderColor: '#c084fc', color: '#7e22ce', bgcolor: '#faf5ff', '&:hover': { bgcolor: '#f3e8ff' } }
                          : (bullFlag && !selected
                            ? { borderColor: '#22d3ee', color: '#0e7490', bgcolor: '#ecfeff', '&:hover': { bgcolor: '#cffafe' } }
                            : {})),
                      }}
                    />
                  );
                })}
                {entryFilter && visibleChips.length === 0 ? (
                  <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0, fontWeight: 600 }}>
                    {entryProgressing
                      ? t('구간 확인 중…', 'Checking zones…')
                      : t(`지금은 구간 안에 있는 ${mode === 'crypto' ? '코인' : '종목'}이 없어요`, `No ${mode === 'crypto' ? 'coins' : 'stocks'} in the zone right now`)}
                  </Typography>
                ) : null}
              </Box>
              {mode === 'crypto' ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {t(
                    '업비트 원화(KRW) 마켓 전체 · 🎯 = 돌파 후 매수 추천 구간 안 · 👀 = 돌파 전 관심 구간 안 · 🚩 = 상승 깃발·삼각수렴 패턴',
                    'All Upbit KRW markets · 🎯 = inside buy zone after breakout · 👀 = inside watch zone before breakout · 🚩 = bull flag / pennant pattern',
                  )}
                  {entryProgressing ? t(` (확인 중 ${entryProgress.done}/${entryProgress.total})`, ` (checking ${entryProgress.done}/${entryProgress.total})`) : ''}
                </Typography>
              ) : mode === 'us' ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {t(
                    '미국주식 S&P500·나스닥100 518종목 · $ 달러 표시 · 🎯 = 돌파 후 매수 추천 구간 안 · 👀 = 돌파 전 관심 구간 안 · 🚩 = 상승 깃발·삼각수렴 패턴',
                    'US stocks: 518 S&P 500 / Nasdaq 100 tickers · priced in $ · 🎯 = inside buy zone after breakout · 👀 = inside watch zone before breakout · 🚩 = bull flag / pennant pattern',
                  )}
                  {entryProgressing ? t(` (확인 중 ${entryProgress.done}/${entryProgress.total})`, ` (checking ${entryProgress.done}/${entryProgress.total})`) : ''}
                </Typography>
              ) : signalDateLabel ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {t(
                    `숫자는 ${signalDateLabel} KIS 매수 시그널 개수 · 🎯 = 돌파 후 매수 추천 구간 안 · 👀 = 돌파 전 관심 구간 안 · 🚩 = 상승 깃발·삼각수렴 패턴`,
                    `Number = count of KIS buy signals on ${signalDateLabel} · 🎯 = inside buy zone after breakout · 👀 = inside watch zone before breakout · 🚩 = bull flag / pennant pattern`,
                  )}
                  {entryProgressing ? t(` (확인 중 ${entryProgress.done}/${entryProgress.total})`, ` (checking ${entryProgress.done}/${entryProgress.total})`) : ''}
                </Typography>
              ) : null}
            </Grid>
          </Grid>
        </Paper>

        <Grid container spacing={2}>
          {/* 차트 영역 */}
          <Grid size={{ xs: 12, lg: 8 }}>
            <Paper elevation={0} sx={{ p: { xs: 1.25, md: 1.75 }, borderRadius: 3, border: '1px solid #e2e8f0', bgcolor: 'white' }}>
              {/* 종목 헤더 */}
              <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1 }}>
                <Box sx={{ minWidth: 0 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                    <Typography variant="h6" fontWeight={800} sx={{ fontSize: { xs: '1.05rem', md: '1.25rem' } }}>
                      {stockLabel(stock)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                      {stock.code}{stock.market ? ` · ${marketLabel(stock.market)}` : ''}
                    </Typography>
                  </Box>
                  {lastCandle ? (
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color: priceColor, fontSize: { xs: '1.25rem', md: '1.45rem' } }}>
                        {fmtMoney(lastCandle.close)}
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: priceColor }}>
                        {isUp ? '+' : ''}{fmtMoney(changeAmount)} ({isUp ? '+' : ''}{changePct.toFixed(2)}%)
                      </Typography>
                    </Box>
                  ) : null}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  {PERIODS.map((p) => (
                    <Button
                      key={p.value}
                      size="small"
                      onClick={() => handlePeriod(p.value)}
                      variant={period === p.value ? 'contained' : 'outlined'}
                      sx={{ minWidth: 0, px: 1.25, py: 0.35, borderRadius: 2, fontWeight: 700, fontSize: '0.78rem' }}
                    >
                      {lang === 'en' ? p.labelEn : p.label}
                    </Button>
                  ))}
                </Box>
              </Box>

              {/* 차트 캔버스 */}
              {loading ? (
                <Box sx={{ height: isMobile ? 420 : 500, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.25, bgcolor: '#0b1220', borderRadius: 3, color: '#e2e8f0' }}>
                  <CircularProgress size={28} sx={{ color: '#60a5fa' }} />
                  <Typography variant="body2" fontWeight={600}>{t(`${stock.name} 일봉 불러오는 중…`, `Loading ${stockLabel(stock)} daily candles…`)}</Typography>
                </Box>
              ) : error ? (
                <Box sx={{ height: isMobile ? 360 : 440, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.5, bgcolor: '#0b1220', borderRadius: 3, color: '#e2e8f0', px: 2, textAlign: 'center' }}>
                  <Typography variant="body2" fontWeight={700}>{localizeChartError(error, lang)}</Typography>
                  <Button size="small" variant="contained" onClick={() => { setLoadState({ code: null, data: null, error: null }); setRetryKey((v) => v + 1); }} sx={{ fontWeight: 700 }}>
                    {t('다시 불러오기', 'Retry')}
                  </Button>
                </Box>
              ) : (
                <CandleChart
                  candles={visibleCandles}
                  analysis={analysis}
                  showAuto={showAuto}
                  showTp={showTp}
                  tpPlan={tpPlan}
                  signals={visibleSignals}
                  tool={tool}
                  drawings={drawings}
                  onAddDrawing={handleAddDrawing}
                  height={isMobile ? 400 : 500}
                  currency={currency}
                />
              )}

              {/* 범례 + 데이터 출처 */}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: { xs: 0.75, md: 1.5 }, mt: 1, px: 0.25 }}>
                {legendItems.map((item) => (
                  <Box key={item.label} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 9, height: 9, borderRadius: 0.5, bgcolor: item.color, flexShrink: 0 }} />
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.71rem', fontWeight: 600 }}>
                      {item.label}
                    </Typography>
                  </Box>
                ))}
              </Box>
              {viewGuide ? (
                <Box sx={{ mt: 0.85, px: 1, py: 0.6, borderRadius: 1.5, bgcolor: '#fffbeb', border: '1px solid #fde68a' }}>
                  <Typography sx={{ fontSize: { xs: '0.73rem', md: '0.78rem' }, fontWeight: 800, color: '#92400e', lineHeight: 1.45, wordBreak: 'keep-all' }}>
                    {viewGuide}
                  </Typography>
                </Box>
              ) : null}
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mt: 1, flexWrap: 'wrap' }}>
                <Typography variant="caption" color="text.secondary">
                  {localizeSourceLabel(data, lang)} · {t(`최근 ${lastCandle?.date || '-'} 종가 기준`, `latest close ${lastCandle?.date || '-'}`)}
                  {data?.source === 'sample' ? t(' · 실시간 연결 실패로 내장 데이터 표시 중', ' · showing built-in data (live connection failed)') : ''}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                  <Button
                    size="small"
                    variant={showTp ? 'contained' : 'outlined'}
                    color={showTp ? 'success' : 'primary'}
                    aria-pressed={showTp}
                    onClick={() => setShowTp((v) => !v)}
                    sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', fontSize: '0.75rem', py: 0.25 }}
                  >
                    {t(`🎯 1~3차 익절·승률 ${showTp ? '끄기' : '켜기'}`, `🎯 TP1–3 & Win Rate: ${showTp ? 'Hide' : 'Show'}`)}
                  </Button>
                  <Button
                    size="small"
                    variant={showAuto ? 'outlined' : 'contained'}
                    onClick={() => setShowAuto((v) => !v)}
                    sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', fontSize: '0.75rem', py: 0.25 }}
                  >
                    {t(`자동 분석 표시 ${showAuto ? '끄기' : '켜기'}`, `Auto analysis: ${showAuto ? 'Hide' : 'Show'}`)}
                  </Button>
                </Box>
              </Box>

              {/* 모바일·태블릿: 캔들을 가리지 않는 전용 통계 카드 */}
              {showTp ? (
                <Box sx={{ display: { xs: 'block', lg: 'none' }, mt: 1.5 }}>
                  <WinRateCard backtest={backtest} dense />
                </Box>
              ) : null}
            </Paper>

            {/* 그리기 툴바 */}
            <Paper elevation={0} sx={{ p: { xs: 1.25, md: 1.75 }, borderRadius: 3, border: '1px solid #e2e8f0', bgcolor: 'white', mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>
                {t('직접 그리기', 'Draw on Chart')}
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
                {TOOLS.map((item) => (
                  <Button
                    key={item.key}
                    size="small"
                    variant={tool === item.key ? 'contained' : 'outlined'}
                    onClick={() => setTool(item.key)}
                    sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                  >
                    {lang === 'en' ? item.labelEn : item.label}
                  </Button>
                ))}
                <Divider orientation="vertical" flexItem sx={{ mx: 0.25, display: { xs: 'none', sm: 'block' } }} />
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  startIcon={<UndoIcon fontSize="small" />}
                  onClick={handleUndo}
                  disabled={drawings.length === 0}
                  sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                >
                  {t('마지막 지우기', 'Undo')}
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  color="inherit"
                  startIcon={<DeleteOutlineIcon fontSize="small" />}
                  onClick={handleClear}
                  disabled={drawings.length === 0}
                  sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                >
                  {t('전체 지우기', 'Clear All')}
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="secondary"
                  startIcon={<RestartAltIcon fontSize="small" />}
                  onClick={handleReapplyAuto}
                  sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                >
                  {t('자동 분석 다시 적용', 'Reapply Auto Analysis')}
                </Button>
              </Box>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1, lineHeight: 1.6 }}>
                {notice || t(`지금 도구: ${activeTool.label} — ${activeTool.hint}`, `Current tool: ${activeTool.label} — ${activeTool.hint}`)}
              </Typography>
              {drawings.length > 0 ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {t(`직접 그린 도형 ${drawings.length}개 표시 중`, `${drawings.length} manual drawing${drawings.length === 1 ? '' : 's'} shown`)}
                </Typography>
              ) : null}
            </Paper>
          </Grid>

          {/* 요약 패널 */}
          <Grid size={{ xs: 12, lg: 4 }}>
            {/* 데스크톱(lg 이상): 차트 우상단에 오는 과거 승률 대시보드 */}
            {showTp ? (
              <Box sx={{ display: { xs: 'none', lg: 'block' }, mb: 2 }}>
                <WinRateCard backtest={backtest} dense />
              </Box>
            ) : null}
            <Paper elevation={0} sx={{ p: { xs: 1.75, md: 2 }, borderRadius: 3, border: '1px solid #e2e8f0', bgcolor: 'white', position: { lg: 'sticky' }, top: { lg: 76 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}>
                <Typography variant="subtitle1" fontWeight={800} sx={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {t('자동 분석 요약', 'Auto Analysis Summary')}
                </Typography>
                {analysis ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {entryEval.inEntryZone ? (
                      <Chip
                        size="small"
                        label={t('🎯 매수 추천 구간 안', '🎯 In Buy Zone')}
                        sx={{ bgcolor: '#f3e8ff', color: '#7e22ce', fontWeight: 800 }}
                      />
                    ) : null}
                    {entryEval.inWatchZone ? (
                      <Chip
                        size="small"
                        label={t('👀 관심 구간 · 돌파 전', '👀 Watch Zone · pre-breakout')}
                        sx={{ bgcolor: '#f1f5f9', color: '#475569', fontWeight: 800 }}
                      />
                    ) : null}
                    <Chip
                      size="small"
                      icon={analysis.trend === 'up' ? <TrendingUpIcon sx={{ fontSize: 15 }} /> : analysis.trend === 'down' ? <TrendingDownIcon sx={{ fontSize: 15 }} /> : undefined}
                      label={trendMeta.label}
                      sx={{ bgcolor: `${trendMeta.color}1a`, color: trendMeta.color, fontWeight: 800 }}
                    />
                  </Box>
                ) : null}
              </Box>

              {analysis ? (
                <Box sx={{ mb: 1.25, px: 1, py: 0.6, borderRadius: 1.5, bgcolor: '#fffbeb', border: '1px solid #fde68a' }}>
                  <Typography sx={{ fontSize: '0.74rem', fontWeight: 800, color: '#92400e', lineHeight: 1.45, wordBreak: 'keep-all' }}>
                    {viewGuide}
                  </Typography>
                </Box>
              ) : null}

              {!analysis ? (
                <Typography variant="body2" color="text.secondary">
                  {t('차트를 불러오면 자동 분석 요약이 표시됩니다.', 'Load a chart to see the auto analysis summary.')}
                </Typography>
              ) : (
                <>
                  {/* 현재가 */}
                  <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f8fafc', mb: 1.25 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>{t('현재가 (최근 종가)', 'Current Price (last close)')}</Typography>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color: priceColor }}>
                        {fmtMoney(analysis.currentPrice)}
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: priceColor }}>
                        {isUp ? '+' : ''}{fmtMoney(changeAmount)} ({isUp ? '+' : ''}{changePct.toFixed(2)}%)
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">{t(`${analysis.lastDate} 종가`, `Close · ${analysis.lastDate}`)}</Typography>
                  </Box>

                  {analysis.bullFlag ? (
                    <Box sx={{ p: 1.25, mb: 1.25, borderRadius: 2, bgcolor: '#ecfeff', border: '1px solid #a5f3fc' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
                        <Typography variant="caption" fontWeight={800} color="#0e7490" sx={{ fontSize: '0.78rem' }}>
                          {t('🚩 상승 깃발 · 삼각수렴', '🚩 Bull Flag · Pennant')}
                        </Typography>
                        <Chip
                          size="small"
                          label={analysis.bullFlag.status === 'breakout'
                            ? t('🚩 상승 깃발 돌파', '🚩 Bull Flag Breakout')
                            : t('🚩 상승 깃발 수렴 중', '🚩 Bull Flag Forming')}
                          sx={{
                            height: 22,
                            fontWeight: 800,
                            ...(analysis.bullFlag.status === 'breakout'
                              ? { bgcolor: '#0891b2', color: '#fff' }
                              : { bgcolor: '#cffafe', color: '#0e7490' }),
                          }}
                        />
                      </Box>
                      <StatRow
                        label={t('깃대 상승률', 'Pole Gain')}
                        value={`+${analysis.bullFlag.poleGainPct}%`}
                        sub={visibleCandles[analysis.bullFlag.poleStartIdx]?.date && visibleCandles[analysis.bullFlag.poleEndIdx]?.date
                          ? t(
                            `깃대 ${visibleCandles[analysis.bullFlag.poleStartIdx].date.slice(5).replace('-', '.')} → ${visibleCandles[analysis.bullFlag.poleEndIdx].date.slice(5).replace('-', '.')} (${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1}봉)`,
                            `Pole ${visibleCandles[analysis.bullFlag.poleStartIdx].date.slice(5).replace('-', '.')} → ${visibleCandles[analysis.bullFlag.poleEndIdx].date.slice(5).replace('-', '.')} (${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1} bars)`,
                          )
                          : t(`깃대 ${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1}봉 급등`, `Pole: ${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1}-bar surge`)}
                        color="#0e7490"
                      />
                      <StatRow
                        label={t('상단 돌파 기준선', 'Breakout Line')}
                        value={fmtMoney(analysis.bullFlag.breakoutPrice)}
                        sub={analysis.bullFlag.status === 'breakout'
                          ? t('최근 종가가 수렴 상단선을 돌파', 'Last close broke above the upper line')
                          : t('종가가 이 선 위로 마감하면 돌파', 'Breakout when a close finishes above this line')}
                        color="#0e7490"
                      />
                      <StatRow
                        label={t('패턴 목표가', 'Pattern Target')}
                        value={fmtMoney(analysis.bullFlag.targetPrice)}
                        sub={t('돌파 기준선 + 깃대 상승폭', 'Breakout line + pole height')}
                        color="#059669"
                      />
                    </Box>
                  ) : null}

                  {/* FVG(페어 밸류 갭) — 최근 120봉 안 미충족 갭 목록 (최신순) */}
                  <Box sx={{ p: 1.25, mb: 1.25, borderRadius: 2, bgcolor: '#fdf2f8', border: '1px solid #fbcfe8' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
                      <Typography variant="caption" fontWeight={800} color="#9d174d" sx={{ fontSize: '0.78rem' }}>
                        {t('🟪 FVG(페어 밸류 갭)', '🟪 FVG (Fair Value Gap)')}
                      </Typography>
                      <Chip
                        size="small"
                        label={fvgs.length > 0
                          ? t(`미충족 ${fvgs.length}개`, `${fvgs.length} open`)
                          : t('없음', 'None')}
                        sx={{
                          height: 22,
                          fontWeight: 800,
                          ...(fvgs.length > 0 ? { bgcolor: '#fbcfe8', color: '#9d174d' } : { bgcolor: '#f1f5f9', color: '#475569' }),
                        }}
                      />
                    </Box>
                    {fvgs.length === 0 ? (
                      <Typography variant="caption" color="text.secondary" display="block" sx={{ lineHeight: 1.45 }}>
                        {t(`최근 ${ANALYSIS_BARS}봉 안에 아직 안 메운 FVG가 없어요.`, `No unfilled FVG in the last ${ANALYSIS_BARS} bars.`)}
                      </Typography>
                    ) : (
                      fvgs.map((f, idx) => {
                        const dirLabel = f.direction === 'bullish' ? t('불리시(상승)', 'Bullish') : t('베어리시(하락)', 'Bearish');
                        const posLabel = f.pricePosition === 'inside'
                          ? t('현재가가 FVG 안', 'Price inside FVG')
                          : f.pricePosition === 'below'
                            ? t('현재가가 FVG 아래', 'Price below FVG')
                            : t('현재가가 FVG 위', 'Price above FVG');
                        const dateLabel = f.createdDate
                          ? t(`${f.createdDate.slice(5).replace('-', '.')} 생성`, `created ${f.createdDate.slice(5).replace('-', '.')}`)
                          : t('생성', 'created');
                        const range = `${fmtMoney(f.low)} ~ ${fmtMoney(f.high)}`;
                        return (
                          <Box
                            key={`${f.direction}-${f.createdAtIndex}-${idx}`}
                            sx={{
                              py: 0.6,
                              ...(idx > 0 ? { borderTop: '1px dashed #fbcfe8' } : {}),
                              ...(f.overlapsEntry
                                ? { mt: 0.5, px: 0.75, borderRadius: 1.5, bgcolor: '#fefce8', border: '1px solid #fde047' }
                                : {}),
                            }}
                          >
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'baseline' }}>
                              <Typography variant="caption" sx={{ fontWeight: 800, color: f.direction === 'bullish' ? '#be185d' : '#475569', fontSize: '0.72rem' }}>
                                {dirLabel} · {dateLabel}
                              </Typography>
                              <Typography variant="body2" sx={{ fontWeight: 800, color: f.overlapsEntry ? '#854d0e' : '#0f172a', fontSize: '0.8rem', wordBreak: 'keep-all' }}>
                                {range}
                              </Typography>
                            </Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.7rem', lineHeight: 1.4 }}>
                              {posLabel}{f.fillRatio > 0 && f.fillRatio < 1 ? t(` · ${Math.round(f.fillRatio * 100)}% 메움(아직 유효)`, ` · ${Math.round(f.fillRatio * 100)}% filled (still valid)`) : ''}
                            </Typography>
                            {f.overlapsEntry ? (
                              <Typography variant="caption" sx={{ display: 'block', fontWeight: 800, color: '#854d0e', fontSize: '0.72rem', lineHeight: 1.4 }}>
                                {t('✓ 눌림목 구간과 겹침 — 더 좋은 자리', '✓ Overlaps the pullback zone — better spot')}
                              </Typography>
                            ) : null}
                          </Box>
                        );
                      })
                    )}
                  </Box>

                  {analysis.bos ? (
                    <StatRow
                      label={t('매입 돌파 기준선', 'Breakout Line')}
                      value={fmtMoney(analysis.bos.level)}
                      sub={analysis.bos.broken
                        ? t('종가로 돌파 완료 — 지지 여부 확인 구간', 'Closed above — check for support')
                        : t(`돌파 대기 — 종가가 ${fmtMoney(analysis.bos.level)} 위로 마감하면 돌파 완료`, `Awaiting breakout — a close above ${fmtMoney(analysis.bos.level)} confirms it`)}
                      color="#b45309"
                    />
                  ) : null}
                  {analysis.volumeCheck ? (
                    <StatRow
                      label={t('돌파 거래량', 'Breakout Volume')}
                      value={Number.isFinite(analysis.volumeCheck.ratio)
                        ? (analysis.volumeCheck.ok
                          ? t(`20일 평균의 ${formatVolumeRatio(analysis.volumeCheck.ratio)}배 ✓ 거래량 확인`, `${formatVolumeRatio(analysis.volumeCheck.ratio)}x the 20-day average ✓ Volume confirmed`)
                          : t(`⚠️ 20일 평균의 ${formatVolumeRatio(analysis.volumeCheck.ratio)}배 — 거래량 부족`, `⚠️ ${formatVolumeRatio(analysis.volumeCheck.ratio)}x the 20-day average — Low volume`))
                        : t('평균 거래량 0 — 배수 계산 불가', 'Average volume is 0 — ratio unavailable')}
                      sub={Number.isFinite(analysis.volumeCheck.ratio)
                        ? t(
                          `돌파 봉 ${formatVolume(analysis.volumeCheck.volume, lang)} ÷ 직전 ${BREAKOUT_VOLUME_PERIOD}봉 평균 ${formatVolume(analysis.volumeCheck.avgVolume, lang)} · 기준 ${analysis.volumeCheck.minRatio ?? BREAKOUT_VOLUME_MIN_RATIO}배 이상`,
                          `Breakout bar ${formatVolume(analysis.volumeCheck.volume, lang)} ÷ prior ${BREAKOUT_VOLUME_PERIOD}-bar avg ${formatVolume(analysis.volumeCheck.avgVolume, lang)} · min ${analysis.volumeCheck.minRatio ?? BREAKOUT_VOLUME_MIN_RATIO}x`,
                        )
                        : t(`직전 ${BREAKOUT_VOLUME_PERIOD}봉 평균 거래량이 0이라 배수를 계산할 수 없어요`, `Prior ${BREAKOUT_VOLUME_PERIOD}-bar average volume is 0, so the ratio cannot be calculated`)}
                      color={analysis.volumeCheck.ok ? '#059669' : '#b45309'}
                    />
                  ) : null}
                  {analysis.entry ? (
                    <StatRow
                      label={analysis.entry.confirmed ? t('매수 추천 구간', 'Pullback Buy Zone') : t('관심 구간 (돌파 전)', 'Watch Zone (pre-breakout)')}
                      value={`${fmtMoney(analysis.entry.low)} ~ ${fmtMoney(analysis.entry.high)}`}
                      sub={analysis.entry.confirmed
                        ? (entryEval.inEntryZone
                          ? t('🎯 돌파 확인 · 현재가가 구간 안', '🎯 Breakout confirmed · price is in the zone')
                          : t('돌파 확인 · 현재가는 구간 밖', 'Breakout confirmed · price is outside the zone'))
                        : t(
                          `아직 돌파 전이라 진입 신호가 아닙니다 · 현재가는 구간 ${entryEval.inWatchZone ? '안' : '밖'}`,
                          `Not an entry signal before breakout · price is ${entryEval.inWatchZone ? 'inside' : 'outside'} the zone`,
                        )}
                      color="#7e22ce"
                    />
                  ) : null}
                  {Number.isFinite(analysis.stop) ? (
                    <StatRow
                      label={t('손절가 (추세 이탈)', 'Stop Loss (trend exit)')}
                      value={fmtMoney(analysis.stop)}
                      sub={t('진입 저점 − 평균 변동폭×0.5 버퍼', 'Entry low − 0.5 × average range buffer')}
                      color="#dc2626"
                    />
                  ) : null}
                  {rr ? (
                    <>
                      <StatRow
                        label={t('1차 익절 목표 (1.272)', 'TP1 Target (1.272)')}
                        value={fmtMoney(rr.target1)}
                        sub={t(`현재가 대비 ${formatSignedPrice(rr.current?.reward1, currency, lang)}`, `vs. current price ${formatSignedPrice(rr.current?.reward1, currency, lang)}`)}
                        color="#059669"
                      />
                      <StatRow
                        label={t('2차 익절 목표 (1.414)', 'TP2 Target (1.414)')}
                        value={fmtMoney(rr.target2)}
                        sub={t(`현재가 대비 ${formatSignedPrice(rr.current?.reward2, currency, lang)}`, `vs. current price ${formatSignedPrice(rr.current?.reward2, currency, lang)}`)}
                        color="#059669"
                      />
                      {Number.isFinite(tpPlan?.tp3) ? (
                        <StatRow
                          label={t('3차 익절 목표 (1.618)', 'TP3 Target (1.618)')}
                          value={fmtMoney(tpPlan.tp3)}
                          sub={t('3단계 익절 마지막 목표 · 피보나치 1.618 확장', 'Final TP target · Fibonacci 1.618 extension')}
                          color="#7e22ce"
                        />
                      ) : null}
                      <RiskRewardBox rr={rr} entry={analysis.entry} currency={currency} />
                    </>
                  ) : null}

                  {analysis.fib ? (
                    <Box sx={{ mt: 1.25 }}>
                      <Divider sx={{ mb: 1 }} />
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>
                        {t('피보나치 기준 (저점 0 → 고점 1)', 'Fibonacci Reference (low 0 → high 1)')}
                      </Typography>
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 0.5, mt: 0.75 }}>
                        {analysis.fib.levels.map((lv) => (
                          <Box key={lv.ratio} sx={{ textAlign: 'center', p: 0.5, borderRadius: 1.5, bgcolor: lv.isTarget ? '#ecfdf5' : '#f8fafc' }}>
                            <Typography variant="caption" sx={{ display: 'block', fontWeight: 800, color: lv.isTarget ? '#047857' : '#475569', fontSize: '0.68rem' }}>
                              {lv.ratio}
                            </Typography>
                            <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, color: lv.isTarget ? '#047857' : '#0f172a', fontSize: '0.68rem', wordBreak: 'break-all' }}>
                              {currency === 'USD'
                                ? formatUsd(lv.price)
                                : (lang === 'en' ? `₩${formatPriceNumber(lv.price)}` : formatPriceNumber(lv.price))}
                            </Typography>
                          </Box>
                        ))}
                      </Box>
                    </Box>
                  ) : null}

                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5, lineHeight: 1.55 }}>
                    {t(
                      `※ 참고용 기술적 분석이며 투자 권유·매매 신호가 아닙니다. 시세는 최근 일봉 기준으로 지연될 수 있어요. 자동 분석은 화면에 보이는 봉 수와 관계없이 항상 최근 ${ANALYSIS_BARS}봉으로 계산합니다.`,
                      `※ Technical analysis for reference only — not investment advice or a trading signal. Prices may be delayed daily data. Auto analysis always uses the latest ${ANALYSIS_BARS} bars regardless of how many bars are shown.`,
                    )}
                  </Typography>
                </>
              )}
            </Paper>
          </Grid>
        </Grid>
      </Container>

      {lang === 'en' ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'block', textAlign: 'center', px: 2, py: 2, bgcolor: '#f1f5f9' }}
        >
          Not financial advice. For informational purposes only.
        </Typography>
      ) : null}

      <PublicFooter />
    </Box>
  );
}

export default ChartToolPage;
