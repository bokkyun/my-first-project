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
import PublicFooter from '../components/common/PublicFooter';
import {
  ANALYSIS_BARS,
  analyzePriceAction,
  buildStrategyGuide,
  evaluateEntryLong,
  formatRatio,
  formatWon,
  shiftAnalysis,
} from '../utils/priceAction';
import {
  DEFAULT_STOCK_CODE,
  FEATURED_STOCKS,
  fetchDailyCandles,
  fetchLatestSignalStocks,
  getStockMeta,
  searchKrStocks,
} from '../utils/chartData';

const PERIODS = [
  { value: 60, label: '60봉' },
  { value: 120, label: '120봉' },
  { value: 200, label: '200봉' },
];

const TOOLS = [
  { key: 'select', label: '선택/이동', hint: '차트 위에서 크로스헤어로 시가·고가·저가·종가와 거래량을 확인하세요.' },
  { key: 'channel', label: '추세 채널', hint: '평행 채널의 기준이 될 두 점을 차례로 눌러 주세요. 채널 폭은 캔들 고저에 맞춰 자동으로 그려집니다.' },
  { key: 'bos', label: '돌파선', hint: '돌파선을 그을 가격 위치를 차트에서 한 번 눌러 주세요.' },
  { key: 'zone', label: '매수 구간 박스', hint: '박스를 끌어서 그리거나, 두 점을 차례로 눌러 주세요.' },
  { key: 'fib', label: '목표가 계산(피보나치)', hint: '저점이 될 점 → 고점이 될 점 순서로 두 점을 눌러 주세요. (0 / 0.786 / 1 / 1.272 / 1.414)' },
];

const TREND_META = {
  up: { label: '상승 추세', color: '#f04452' },
  down: { label: '하락 추세', color: '#3b82f6' },
  range: { label: '박스권', color: '#64748b' },
};

// 빠른 선택 칩의 🎯·👀 배지도 차트와 같은 기간(ANALYSIS_BARS)으로 백그라운드 분석
const ENTRY_CHIP_CONCURRENCY = 4;

const LEGEND_ITEMS = [
  { color: '#3b82f6', label: '추세 채널 (상단·중심·하단)' },
  { color: '#f59e0b', label: '돌파선 (넘어야 할 최근 고점)' },
  { color: '#a855f7', label: '매수 구간 (돌파 후) · 관심 구간 (돌파 전)' },
  { color: '#22d3ee', label: '🚩 Bull Flag·삼각수렴 (상단 시안 · 하단 주황)' },
  { color: '#34d399', label: '1차·2차 목표가' },
  { color: '#f87171', label: '손절가 (추세 이탈)' },
];

/** 부호를 붙인 금액 (예: +748원, -1,647원) */
function formatSignedWon(value) {
  if (!Number.isFinite(value)) return '-';
  return `${value > 0 ? '+' : ''}${formatWon(value)}`;
}

const GUIDE_VIEW = {
  fit: { icon: '✅', title: '차트 전략 조건에 맞는 자리', tone: 'good' },
  waitBreak: { icon: '⏳', title: '아직 기다릴 자리 (돌파 전)', tone: 'mid' },
  waitPullback: { icon: '⏳', title: '내려오길 기다릴 자리', tone: 'mid' },
  lowReward: { icon: '⚠️', title: '먹을 것보다 위험이 큰 자리', tone: 'bad' },
  weak: { icon: '⚠️', title: '매수 구간 아래로 밀린 자리', tone: 'bad' },
  broken: { icon: '⛔', title: '이 전략은 끝난 자리', tone: 'bad' },
  done: { icon: '🏁', title: '이미 목표가에 도달한 자리', tone: 'mid' },
};

const TERMS = [
  ['돌파선', '최근에 막혔던 고점입니다. 종가가 이 가격을 넘으면 "돌파"라고 봅니다. (전문 용어: BOS)'],
  ['매수 구간', '돌파하기 직전에 잠깐 눌렸던 가격대입니다. 돌파한 뒤 이 가격까지 다시 내려왔을 때 사는 것이 이 전략입니다. (Entry Long)'],
  ['손절가', '이 아래로 내려가면 예상이 틀린 것으로 보고 정리하는 가격입니다.'],
  ['목표가', '최근 오른 폭을 기준으로 계산한 다음 도착 예상 가격입니다. (피보나치 1.272·1.414)'],
  ['손익비', '틀리면 잃는 돈과 맞으면 버는 돈의 비율입니다. 1 : 1.5 이상을 기준으로 봅니다.'],
];

// 조건 충족(fit) 시점을 과거 일봉으로 시험한 결과. 계산 방식을 바꾸면 다시 시험해 고친다.
// 주요 46개 종목, 2023.5~2026.11, 다음 날 시가 매수, 목표·손절 또는 20거래일 뒤 정리, 비용 0.25%
const BACKTEST = { count: 736, target: 19, stop: 53, avg: -0.1, anyDay: 2.0 };

/** 지금 가격이 차트 전략에 맞는지 결론부터 쉬운 말로 */
function StrategyGuideBox({ guide }) {
  const [showTerms, setShowTerms] = useState(false);
  if (!guide) return null;
  const view = GUIDE_VIEW[guide.state];
  const tone = RR_TONES[view.tone];
  const zone = guide.buyZone ? `${formatWon(guide.buyZone.low)} ~ ${formatWon(guide.buyZone.high)}` : null;
  const message = {
    fit: `돌파한 뒤 매수 구간까지 내려왔고 손익비도 괜찮습니다. ${formatWon(guide.stop)} 아래로 가면 전략이 틀린 것입니다.`,
    waitBreak: `종가가 ${formatWon(guide.breakLevel)}을 넘는지 먼저 보세요. 넘으면 그때 매수 구간이 정해집니다. 지금 사는 것은 이 전략에 맞지 않습니다.`,
    waitPullback: zone
      ? `돌파는 했지만 지금은 매수 구간보다 비쌉니다. ${zone}까지 내려오면 전략 조건에 맞습니다.`
      : '돌파는 했지만 지금은 매수 구간보다 비쌉니다.',
    lowReward: zone
      ? `매수 구간 안이지만 손익비가 모자랍니다. ${formatWon(guide.buyZone.high)} 이하로 내려오면 조건에 맞습니다.`
      : '목표가까지 남은 폭이 작아 이 전략에 맞는 매수 가격이 없습니다.',
    weak: `매수 구간 아래로 내려왔습니다. ${formatWon(guide.stop)}을 지키는지 확인이 먼저입니다.`,
    broken: `손절가 ${formatWon(guide.stop)} 아래입니다. 새 돌파선이 생길 때까지 기다리는 것이 이 전략입니다.`,
    done: '목표가까지 올라와 새로 사기에는 늦은 자리입니다. 다음 눌림을 기다리세요.',
  }[guide.state];
  const checks = [
    [guide.brokeOut, '돌파선을 넘었나요?', guide.brokeOut ? `${formatWon(guide.breakLevel)} 돌파` : `${formatWon(guide.breakLevel)} 아직 못 넘음`],
    [guide.inZone, '매수 구간까지 내려왔나요?', guide.brokeOut ? (guide.inZone ? '구간 안' : '구간 밖') : '돌파 뒤에 확인'],
    [guide.goodRr, '손익비가 1 : 1.5 이상인가요?', `지금 ${formatRatio(guide.ratio)}`],
  ];
  return (
    <Box sx={{ p: 1.5, mb: 1.25, borderRadius: 2, bgcolor: tone.bg, border: `1px solid ${tone.border}` }}>
      <Typography variant="caption" color="text.secondary" fontWeight={700}>지금 가격, 차트 전략에 맞을까?</Typography>
      <Typography variant="subtitle1" fontWeight={800} color={tone.text} sx={{ lineHeight: 1.35 }}>{view.icon} {view.title}</Typography>
      <Typography variant="body2" sx={{ mt: 0.5, lineHeight: 1.6, wordBreak: 'keep-all' }}>{message}</Typography>
      <Box sx={{ mt: 1, display: 'grid', gap: 0.5 }}>
        {checks.map(([ok, label, value]) => (
          <Box key={label} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="caption" fontWeight={700}>{ok ? '✅' : '⬜'} {label}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'right' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1, lineHeight: 1.55, wordBreak: 'keep-all' }}>
        📊 조건에 모두 맞은 과거 {BACKTEST.count}번 중 목표 도달 {BACKTEST.target}%, 손절 {BACKTEST.stop}%, 평균 수익 {BACKTEST.avg}%였습니다. 같은 종목을 아무 날이나 사서 20거래일 보유했을 때는 평균 +{BACKTEST.anyDay.toFixed(1)}%였습니다. <b>조건에 맞는다고 수익이 나는 전략은 아니었습니다.</b>
      </Typography>
      <Button size="small" onClick={() => setShowTerms((v) => !v)} aria-expanded={showTerms} sx={{ mt: 0.5, px: 0, minWidth: 0, fontWeight: 700, fontSize: '0.75rem' }}>
        용어 쉽게 보기 {showTerms ? '▲' : '▼'}
      </Button>
      {showTerms ? (
        <Box sx={{ display: 'grid', gap: 0.75 }}>
          {TERMS.map(([term, desc]) => (
            <Typography key={term} variant="caption" sx={{ lineHeight: 1.55, wordBreak: 'keep-all' }}><b>{term}</b> — {desc}</Typography>
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

const RR_TONES = {
  good: { bg: '#ecfdf5', border: '#a7f3d0', text: '#047857' },
  mid: { bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
  bad: { bg: '#fef2f2', border: '#fecaca', text: '#b91c1c' },
};

/** 지금 가격에 샀을 때의 손익비를 크게, 계획 구간에서 샀을 때를 작게 보여준다 */
function RiskRewardBox({ rr, entry }) {
  const now = rr.current;
  const ok = now?.state === 'ok';
  const tone = RR_TONES[ok && now.ratio1 >= 1.5 ? 'good' : ok && now.ratio1 >= 1 ? 'mid' : 'bad'];
  const zoneName = entry?.confirmed ? '매수 구간' : '관심 구간';
  return (
    <Box sx={{ p: 1.25, mt: 1, borderRadius: 2, bgcolor: tone.bg, border: `1px solid ${tone.border}` }}>
      <Typography variant="caption" color={tone.text} fontWeight={800} display="block">
        지금 가격({formatWon(now?.entry)}) 기준 손익비
      </Typography>
      {ok ? (
        <>
          <Typography variant="h6" fontWeight={800} color={tone.text}>{formatRatio(now.ratio1)}</Typography>
          <Typography variant="body2" fontWeight={700} color={tone.text}>
            틀리면 -{formatWon(now.risk)} / 맞으면 +{formatWon(now.reward1)}
          </Typography>
          {now.ratio1 < 1 ? (
            <Typography variant="caption" color={tone.text} display="block">벌 수 있는 돈보다 잃을 수 있는 돈이 더 큽니다.</Typography>
          ) : null}
        </>
      ) : (
        <Typography variant="body2" fontWeight={800} color={tone.text}>
          {now?.state === 'belowStop'
            ? '이미 손절가 아래라 이 계획은 유효하지 않습니다.'
            : '이미 1차 목표가에 도달해 손익비를 계산하지 않습니다.'}
        </Typography>
      )}
      <Divider sx={{ my: 0.75 }} />
      <Typography variant="caption" color="text.secondary" display="block">
        {zoneName} 중간값({formatWon(rr.entry)})에서 산다면 {formatRatio(rr.ratio1)} · 2차 목표까지 {formatRatio(rr.ratio2)}
      </Typography>
      <Typography variant="caption" color="text.secondary" display="block">
        손익비 = 틀렸을 때 잃는 돈 1원당 맞았을 때 버는 돈 (1주, 수수료·세금 제외)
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
  const [searchParams] = useSearchParams();
  const initialStock = useMemo(() => {
    const code = searchParams.get('code') || DEFAULT_STOCK_CODE;
    const meta = getStockMeta(code);
    return meta.code ? meta : getStockMeta(DEFAULT_STOCK_CODE);
  }, [searchParams]);

  const [stock, setStock] = useState(initialStock);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(120);
  const [tool, setTool] = useState('select');
  const [drawings, setDrawings] = useState([]);
  const [showAuto, setShowAuto] = useState(true);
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

  // 최근 거래일 KIS 시그널 상위 종목 (빠른 선택 칩에 추가)
  useEffect(() => {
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
  }, []);

  // 빠른 선택 칩 전체 코드 (대표 종목 + 최근 KIS 시그널 종목)
  const chipCodes = useMemo(() => {
    const codes = [];
    for (const s of FEATURED_STOCKS) codes.push(s.code);
    for (const s of signalInfo.stocks || []) {
      if (s.code && !codes.includes(s.code)) codes.push(s.code);
    }
    return codes;
  }, [signalInfo]);

  // 백그라운드에서 /api/chart 를 병렬 호출해 현재가가 Entry Long 박스 안인지 판별 → 🎯 배지/필터 갱신
  useEffect(() => {
    let active = true;
    const codes = chipCodes;
    if (codes.length === 0) return undefined;
    let cursor = 0;

    const runOne = async (code) => {
      let ev = { hasEntry: false, inEntryZone: false, inWatchZone: false, qualifies: false, rr1: null, rr2: null, bullFlag: null };
      try {
        const res = await fetchDailyCandles(code);
        const candles = (res?.candles || []).slice(-ANALYSIS_BARS);
        const analysis = candles.length >= 20 ? analyzePriceAction(candles) : null;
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
      Array.from({ length: Math.min(ENTRY_CHIP_CONCURRENCY, codes.length) }, () => worker()),
    );
    return () => {
      active = false;
    };
  }, [chipCodes]);

  // 종목 변경 → 일봉 다시 불러오기 (불러오는 중 여부는 loadState.code 와 stock.code 비교로 판단)
  useEffect(() => {
    let active = true;
    const code = stock.code;
    fetchDailyCandles(code)
      .then((res) => {
        if (active) setLoadState({ code, data: res, error: null });
      })
      .catch((e) => {
        if (active) setLoadState({ code, data: null, error: e?.message || '차트 데이터를 불러오지 못했습니다.' });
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
      ? { result: analyzePriceAction(candles), bars: candles.length }
      : null;
  }, [data, analysisNonce]);

  const analysis = useMemo(
    () => (baseAnalysis ? shiftAnalysis(baseAnalysis.result, visibleCandles.length - baseAnalysis.bars) : null),
    [baseAnalysis, visibleCandles.length],
  );

  const searchResults = useMemo(() => searchKrStocks(query, 10), [query]);

  const selectStock = useCallback((next) => {
    if (!next?.code) return;
    const meta = getStockMeta(next.code);
    setStock(meta);
    setDrawings([]);
    setTool('select');
    setQuery('');
  }, []);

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
    setNotice('자동 분석을 다시 적용했습니다.');
  }, []);

  const quickChips = useMemo(() => {
    const list = FEATURED_STOCKS.map((s) => ({ ...s, featured: true }));
    for (const s of signalInfo.stocks || []) {
      if (!list.some((x) => x.code === s.code)) list.push({ ...s, featured: false });
    }
    return list.map((s) => ({ ...s, entry: entryMap[s.code] || null }));
  }, [signalInfo, entryMap]);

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

  const trendMeta = TREND_META[analysis?.trend] || TREND_META.range;
  const rr = analysis?.riskReward || null;
  const entryEval = useMemo(() => evaluateEntryLong(analysis), [analysis]);
  const guide = useMemo(() => buildStrategyGuide(analysis), [analysis]);
  const activeTool = TOOLS.find((t) => t.key === tool) || TOOLS[0];

  const signalDateLabel = signalInfo.date ? signalInfo.date.slice(5).replace('-', '/') : '';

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
              label="차트 전략 쉽게 보기"
              size="small"
              sx={{ bgcolor: '#e0f2fe', color: '#0369a1', fontWeight: 800, display: { xs: 'none', sm: 'inline-flex' } }}
            />
            <Box sx={{ flex: 1 }} />
            <Button component={Link} to="/" size="small" variant="outlined" sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none' }}>
              달력으로
            </Button>
          </Box>
        </Container>
      </Box>

      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 }, flex: 1 }}>
        <Box sx={{ mb: 2 }}>
          <Typography variant="h5" fontWeight={800} sx={{ fontSize: { xs: '1.15rem', md: '1.5rem' }, mb: 0.25 }}>
            차트 분석기
          </Typography>
          <Typography variant="caption" color="text.secondary">
            지금 가격이 차트 전략에 맞는지 쉬운 말로 알려드려요. 돌파선·매수 구간·손절가·목표가를 자동으로 찾고, 직접 그릴 수도 있어요.
          </Typography>
        </Box>

        {/* 한눈에 보는 매수 가이드 (쉬운 한국어 요약) */}
        <BuyGuideCard stock={stock} analysis={analysis} entryEval={entryEval} />

        {/* 종목 검색 + 빠른 선택 */}
        <Paper elevation={0} sx={{ p: { xs: 1.5, md: 2 }, borderRadius: 3, mb: 2, border: '1px solid #e2e8f0', bgcolor: 'white' }}>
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
                getOptionLabel={(option) => (typeof option === 'string' ? option : `${option.name} (${option.code})`)}
                onChange={(_, value) => {
                  if (value && typeof value === 'object') {
                    selectStock(value);
                    return;
                  }
                  if (typeof value === 'string' && value.trim()) {
                    const digits = value.replace(/[^0-9]/g, '');
                    if (digits.length === 6) {
                      selectStock(getStockMeta(digits));
                    } else if (searchResults.length > 0) {
                      selectStock(searchResults[0]);
                    }
                  }
                }}
                noOptionsText="검색 결과가 없습니다. 종목명이나 6자리 종목코드를 입력해 보세요."
                renderOption={(props, option) => {
                  const { key, ...rest } = props;
                  return (
                    <Box component="li" key={`${option.code}-${key}`} {...rest} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                      <Typography variant="body2" fontWeight={700}>{option.name}</Typography>
                      <Typography variant="caption" color="text.secondary">{option.code} · {option.market}</Typography>
                    </Box>
                  );
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder="종목명·종목코드 검색 (예: 삼성전자, 005930)"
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
                  빠른 선택
                </Typography>
                <Chip
                  label={`구간 안 종목만${entryChipCount ? ` ${entryChipCount}` : ''}`}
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
                  const label = `${inEntry ? '🎯 ' : inWatch ? '👀 ' : ''}${bullFlag ? '🚩 ' : ''}${s.name}${s.signalCount ? ` ${s.signalCount}` : ''}`;
                  const chipTitle = [
                    inEntry ? '돌파 확인 후 매수 구간 안' : '',
                    inWatch ? '아직 돌파 전 · 관심 구간 안 (진입 신호 아님)' : '',
                    bullFlag ? `Bull Flag·삼각수렴 패턴 (${bullFlag.status === 'breakout' ? '돌파' : '수렴 중'} · 깃대 +${bullFlag.poleGainPct}%)` : '',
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
                    {entryProgressing ? '구간 확인 중…' : '지금은 구간 안에 있는 종목이 없어요'}
                  </Typography>
                ) : null}
              </Box>
              {signalDateLabel ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  숫자는 {signalDateLabel} KIS 매수 시그널 개수 · 🎯 = 돌파 후 매수 구간 안 · 👀 = 돌파 전 관심 구간 안 · 🚩 = Bull Flag·삼각수렴 패턴
                  {entryProgressing ? ` (확인 중 ${entryProgress.done}/${entryProgress.total})` : ''}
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
                      {stock.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                      {stock.code}{stock.market ? ` · ${stock.market}` : ''}
                    </Typography>
                  </Box>
                  {lastCandle ? (
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color: priceColor, fontSize: { xs: '1.25rem', md: '1.45rem' } }}>
                        {formatWon(lastCandle.close)}
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: priceColor }}>
                        {isUp ? '+' : ''}{formatWon(changeAmount)} ({isUp ? '+' : ''}{changePct.toFixed(2)}%)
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
                      {p.label}
                    </Button>
                  ))}
                </Box>
              </Box>

              {/* 차트 캔버스 */}
              {loading ? (
                <Box sx={{ height: isMobile ? 420 : 500, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.25, bgcolor: '#0b1220', borderRadius: 3, color: '#e2e8f0' }}>
                  <CircularProgress size={28} sx={{ color: '#60a5fa' }} />
                  <Typography variant="body2" fontWeight={600}>{stock.name} 일봉 불러오는 중…</Typography>
                </Box>
              ) : error ? (
                <Box sx={{ height: isMobile ? 360 : 440, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1.5, bgcolor: '#0b1220', borderRadius: 3, color: '#e2e8f0', px: 2, textAlign: 'center' }}>
                  <Typography variant="body2" fontWeight={700}>{error}</Typography>
                  <Button size="small" variant="contained" onClick={() => { setLoadState({ code: null, data: null, error: null }); setRetryKey((v) => v + 1); }} sx={{ fontWeight: 700 }}>
                    다시 불러오기
                  </Button>
                </Box>
              ) : (
                <CandleChart
                  candles={visibleCandles}
                  analysis={analysis}
                  showAuto={showAuto}
                  tool={tool}
                  drawings={drawings}
                  onAddDrawing={handleAddDrawing}
                  height={isMobile ? 400 : 500}
                />
              )}

              {/* 범례 + 데이터 출처 */}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: { xs: 0.75, md: 1.5 }, mt: 1, px: 0.25 }}>
                {LEGEND_ITEMS.map((item) => (
                  <Box key={item.label} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                    <Box sx={{ width: 9, height: 9, borderRadius: 0.5, bgcolor: item.color, flexShrink: 0 }} />
                    <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.71rem', fontWeight: 600 }}>
                      {item.label}
                    </Typography>
                  </Box>
                ))}
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mt: 1, flexWrap: 'wrap' }}>
                <Typography variant="caption" color="text.secondary">
                  {data?.sourceLabel || '일봉 데이터'} · 최근 {lastCandle?.date || '-'} 종가 기준
                  {data?.source === 'sample' ? ' · 실시간 연결 실패로 내장 데이터 표시 중' : ''}
                </Typography>
                <Button
                  size="small"
                  variant={showAuto ? 'outlined' : 'contained'}
                  onClick={() => setShowAuto((v) => !v)}
                  sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', fontSize: '0.75rem', py: 0.25 }}
                >
                  자동 분석 표시 {showAuto ? '끄기' : '켜기'}
                </Button>
              </Box>
            </Paper>

            {/* 그리기 툴바 */}
            <Paper elevation={0} sx={{ p: { xs: 1.25, md: 1.75 }, borderRadius: 3, border: '1px solid #e2e8f0', bgcolor: 'white', mt: 2 }}>
              <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>
                직접 그리기
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, alignItems: 'center' }}>
                {TOOLS.map((t) => (
                  <Button
                    key={t.key}
                    size="small"
                    variant={tool === t.key ? 'contained' : 'outlined'}
                    onClick={() => setTool(t.key)}
                    sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                  >
                    {t.label}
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
                  마지막 지우기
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
                  전체 지우기
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="secondary"
                  startIcon={<RestartAltIcon fontSize="small" />}
                  onClick={handleReapplyAuto}
                  sx={{ borderRadius: 2, fontWeight: 700, textTransform: 'none', py: 0.45 }}
                >
                  자동 분석 다시 적용
                </Button>
              </Box>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1, lineHeight: 1.6 }}>
                {notice || `지금 도구: ${activeTool.label} — ${activeTool.hint}`}
              </Typography>
              {drawings.length > 0 ? (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  직접 그린 도형 {drawings.length}개 표시 중
                </Typography>
              ) : null}
            </Paper>
          </Grid>

          {/* 요약 패널 */}
          <Grid size={{ xs: 12, lg: 4 }}>
            <Paper elevation={0} sx={{ p: { xs: 1.75, md: 2 }, borderRadius: 3, border: '1px solid #e2e8f0', bgcolor: 'white', position: { lg: 'sticky' }, top: { lg: 76 } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}>
                <Typography variant="subtitle1" fontWeight={800}>
                  자동 분석 요약
                </Typography>
                {analysis ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {entryEval.inEntryZone ? (
                      <Chip
                        size="small"
                        label="🎯 매수 구간 안"
                        sx={{ bgcolor: '#f3e8ff', color: '#7e22ce', fontWeight: 800 }}
                      />
                    ) : null}
                    {entryEval.inWatchZone ? (
                      <Chip
                        size="small"
                        label="👀 관심 구간 · 돌파 전"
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

              {!analysis ? (
                <Typography variant="body2" color="text.secondary">
                  차트를 불러오면 자동 분석 요약이 표시됩니다.
                </Typography>
              ) : (
                <>
                  {/* 현재가 */}
                  <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f8fafc', mb: 1.25 }}>
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>현재가 (최근 종가)</Typography>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography variant="h5" fontWeight={800} sx={{ color: priceColor }}>
                        {formatWon(analysis.currentPrice)}
                      </Typography>
                      <Typography variant="body2" fontWeight={700} sx={{ color: priceColor }}>
                        {isUp ? '+' : ''}{formatWon(changeAmount)} ({isUp ? '+' : ''}{changePct.toFixed(2)}%)
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">{analysis.lastDate} 종가</Typography>
                  </Box>

                  <StrategyGuideBox guide={guide} />

                  {analysis.bullFlag ? (
                    <Box sx={{ p: 1.25, mb: 1.25, borderRadius: 2, bgcolor: '#ecfeff', border: '1px solid #a5f3fc' }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5, flexWrap: 'wrap' }}>
                        <Typography variant="caption" fontWeight={800} color="#0e7490" sx={{ fontSize: '0.78rem' }}>
                          🚩 Bull Flag · 삼각수렴
                        </Typography>
                        <Chip
                          size="small"
                          label={analysis.bullFlag.status === 'breakout' ? '🚩 Bull Flag 돌파' : '🚩 Bull Flag 수렴 중'}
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
                        label="깃대 상승률"
                        value={`+${analysis.bullFlag.poleGainPct}%`}
                        sub={visibleCandles[analysis.bullFlag.poleStartIdx]?.date && visibleCandles[analysis.bullFlag.poleEndIdx]?.date
                          ? `깃대 ${visibleCandles[analysis.bullFlag.poleStartIdx].date.slice(5).replace('-', '.')} → ${visibleCandles[analysis.bullFlag.poleEndIdx].date.slice(5).replace('-', '.')} (${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1}봉)`
                          : `깃대 ${analysis.bullFlag.poleEndIdx - analysis.bullFlag.poleStartIdx + 1}봉 급등`}
                        color="#0e7490"
                      />
                      <StatRow
                        label="상단 돌파 기준선"
                        value={formatWon(analysis.bullFlag.breakoutPrice)}
                        sub={analysis.bullFlag.status === 'breakout'
                          ? '최근 종가가 수렴 상단선을 돌파'
                          : '종가가 이 선 위로 마감하면 돌파'}
                        color="#0e7490"
                      />
                      <StatRow
                        label="패턴 목표가"
                        value={formatWon(analysis.bullFlag.targetPrice)}
                        sub="돌파 기준선 + 깃대 상승폭"
                        color="#059669"
                      />
                    </Box>
                  ) : null}

                  {analysis.bos ? (
                    <StatRow
                      label="돌파선"
                      value={formatWon(analysis.bos.level)}
                      sub={analysis.bos.broken ? '넘어섰습니다 · 이 가격 위를 지키는지 보세요' : '최근 고점 · 종가가 이 가격을 넘어야 돌파'}
                      color="#b45309"
                    />
                  ) : null}
                  {analysis.entry ? (
                    <StatRow
                      label={analysis.entry.confirmed ? '매수 구간' : '관심 구간 (돌파 전)'}
                      value={`${formatWon(analysis.entry.low)} ~ ${formatWon(analysis.entry.high)}`}
                      sub={analysis.entry.confirmed
                        ? (entryEval.inEntryZone ? '🎯 돌파 확인 · 현재가가 구간 안' : '돌파 확인 · 현재가는 구간 밖 (내려오길 기다리는 자리)')
                        : `아직 돌파 전이라 진입 신호가 아닙니다 · 현재가는 구간 ${entryEval.inWatchZone ? '안' : '밖'}`}
                      color="#7e22ce"
                    />
                  ) : null}
                  {Number.isFinite(analysis.stop) ? (
                    <StatRow
                      label="손절가"
                      value={formatWon(analysis.stop)}
                      sub="이 아래로 내려가면 전략이 틀린 것"
                      color="#dc2626"
                    />
                  ) : null}
                  {rr ? (
                    <>
                      <StatRow
                        label="1차 목표가"
                        value={formatWon(rr.target1)}
                        sub={`현재가 대비 ${formatSignedWon(rr.current?.reward1)}`}
                        color="#059669"
                      />
                      <StatRow
                        label="2차 목표가"
                        value={formatWon(rr.target2)}
                        sub={`현재가 대비 ${formatSignedWon(rr.current?.reward2)}`}
                        color="#059669"
                      />
                      <RiskRewardBox rr={rr} entry={analysis.entry} />
                    </>
                  ) : null}

                  {analysis.fib ? (
                    <Box sx={{ mt: 1.25 }}>
                      <Divider sx={{ mb: 1 }} />
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>
                        목표가를 계산한 기준 (피보나치: 저점 0 → 고점 1)
                      </Typography>
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0, 1fr))', gap: 0.5, mt: 0.75 }}>
                        {analysis.fib.levels.map((lv) => (
                          <Box key={lv.ratio} sx={{ textAlign: 'center', p: 0.5, borderRadius: 1.5, bgcolor: lv.isTarget ? '#ecfdf5' : '#f8fafc' }}>
                            <Typography variant="caption" sx={{ display: 'block', fontWeight: 800, color: lv.isTarget ? '#047857' : '#475569', fontSize: '0.68rem' }}>
                              {lv.ratio}
                            </Typography>
                            <Typography variant="caption" sx={{ display: 'block', fontWeight: 700, color: lv.isTarget ? '#047857' : '#0f172a', fontSize: '0.68rem', wordBreak: 'break-all' }}>
                              {lv.price >= 1000 ? Math.round(lv.price).toLocaleString('ko-KR') : lv.price.toFixed(1)}
                            </Typography>
                          </Box>
                        ))}
                      </Box>
                    </Box>
                  ) : null}

                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5, lineHeight: 1.55 }}>
                    ※ 한 가지 차트 전략의 조건을 보여주는 참고 자료이며 투자 권유가 아닙니다. 조건에 맞아도 손실이 날 수 있습니다. 시세는 최근 일봉 기준으로 지연될 수 있어요. 자동 분석은 화면에 보이는 봉 수와 관계없이 항상 최근 {ANALYSIS_BARS}봉으로 계산합니다.
                  </Typography>
                </>
              )}
            </Paper>
          </Grid>
        </Grid>
      </Container>

      <PublicFooter />
    </Box>
  );
}

export default ChartToolPage;
