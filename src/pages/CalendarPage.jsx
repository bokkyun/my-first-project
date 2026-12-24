import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Box, Snackbar, Alert, useTheme, Button, Dialog, DialogTitle, DialogContent, IconButton,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ReceiptIcon from '@mui/icons-material/Receipt';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import CandlestickChartIcon from '@mui/icons-material/CandlestickChart';
import CloseIcon from '@mui/icons-material/Close';
import useMediaQuery from '@mui/material/useMediaQuery';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useUserProfile } from '../hooks/useUserProfile';
import { useGroups } from '../hooks/useGroups';
import { useEvents } from '../hooks/useEvents';
import { useNotifications } from '../hooks/useNotifications';
import { useRebAptSplyEvents } from '../hooks/useRebAptSplyEvents';
import { useDartIpoEvents } from '../hooks/useDartIpoEvents';
import { useDartPeriodicReports } from '../hooks/useDartPeriodicReports';
import { useUsEarnings } from '../hooks/useUsEarnings';
import { useFredEconomicEvents } from '../hooks/useFredEconomicEvents';
import { useBokEconomicEvents } from '../hooks/useBokEconomicEvents';
import { useSignalEvents } from '../hooks/useSignalEvents';
import { useTodayHotSignalStocks } from '../hooks/useTodayHotSignalStocks';
import Navbar from '../components/common/Navbar';
import Sidebar from '../components/common/Sidebar';
import CalendarView from '../components/landing/CalendarView';
import EventDialog from '../components/landing/EventDialog';
import EventDetailDialog from '../components/landing/EventDetailDialog';
import ExternalAptEventDialog from '../components/landing/ExternalAptEventDialog';
import ExternalIpoEventDialog from '../components/landing/ExternalIpoEventDialog';
import ExternalUsEarningsEventDialog from '../components/landing/ExternalUsEarningsEventDialog';
import ExternalFredEventDialog from '../components/landing/ExternalFredEventDialog';
import ExternalSignalEventDialog from '../components/landing/ExternalSignalEventDialog';
import DayAgendaDialog from '../components/landing/DayAgendaDialog';
import MyEventSearchDialog from '../components/landing/MyEventSearchDialog';
import { useExpenses } from '../hooks/useExpenses';
import { useStockDailyProfits } from '../hooks/useStockDailyProfits';
import { useStockTrades } from '../hooks/useStockTrades';
import ExternalExpenseEventDialog from '../components/landing/ExternalExpenseEventDialog';
import ExternalStockTradeEventDialog from '../components/landing/ExternalStockTradeEventDialog';
import ReceiptUploader from '../components/ReceiptUploader';
import StockUploader from '../components/StockUploader';
import TodayHotSignalBanner from '../components/landing/TodayHotSignalBanner';
import { eventPassesSidebarCalendarFilters } from '../utils/calendarEventFilters';
import { ALL_BUY_SIGNAL_TYPE_KEYS } from '../constants/buySignalTypes';
import { KR_BUY_SIGNAL_MARKETS, US_BUY_SIGNAL_MARKETS, CRYPTO_MARKET_FILTER, isUsBuySignalMarket, isCryptoBuySignalMarket } from '../constants/buySignalMarkets';
import { useLang } from '../i18n/langContext';
import { withLang } from '../i18n/lang';
import LangToggle from '../components/common/LangToggle';

const SIDEBAR_DEFAULT_FILTERS_KEY = 'moneycal.sidebarDefaultFilters.v1';
const DEFAULT_SIGNAL_TYPE_FILTERS = Object.fromEntries(
  ALL_BUY_SIGNAL_TYPE_KEYS.map((k) => [k, true]),
);
const DEFAULT_SIDEBAR_FILTERS = {
  onlyMySchedules: false,
  showAptSply: true,
  showIpo: true,
  showDartPeriodic: true,
  showUsEarnings: true,
  showFred: true,
  showBok: true,
  showBuySignals: true,
  showUsBuySignals: true,
  showCryptoBuySignals: true,
  signalTypeFilters: DEFAULT_SIGNAL_TYPE_FILTERS,
  showAllGroups: true,
};

function normalizeSidebarFilters(value) {
  const signalTypeFilters = {
    ...DEFAULT_SIDEBAR_FILTERS.signalTypeFilters,
    ...((value && value.signalTypeFilters) || {}),
  };
  return {
    ...DEFAULT_SIDEBAR_FILTERS,
    ...(value && typeof value === 'object' ? value : {}),
    signalTypeFilters,
    /** v1 저장값에 없을 때 미국·코인 매수시그널 기본 ON */
    showUsBuySignals: value?.showUsBuySignals !== false,
    showCryptoBuySignals: value?.showCryptoBuySignals !== false,
  };
}

function readSidebarDefaultFilters() {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_FILTERS;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_DEFAULT_FILTERS_KEY);
    return normalizeSidebarFilters(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_SIDEBAR_FILTERS;
  }
}

function writeSidebarDefaultFilters(value) {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(SIDEBAR_DEFAULT_FILTERS_KEY, JSON.stringify(normalizeSidebarFilters(value)));
}

function localYmd(d) {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `dateStr` YYYY-MM-DD 가 로컬 달력 날짜와 겹치는지 */
function eventOccursOnDate(ev, dateStr) {
  if (!dateStr) return false;
  if ((ev._external === 'signal' && ev._signalRow?.date != null)
    || (ev._external === 'expense' && ev._expenseRow?.date != null)
    || (ev._external === 'stock-trade' && ev._stockTradeRow?.trade_date != null)) {
    const row = ev._signalRow || ev._expenseRow || ev._stockTradeRow;
    const rowYmd = String(row.date || row.trade_date).slice(0, 10);
    return rowYmd === String(dateStr).slice(0, 10);
  }
  if (!ev?.starts_at) return false;
  const start = new Date(ev.starts_at);
  const end = ev.ends_at ? new Date(ev.ends_at) : start;
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return false;
  const [y, m, d] = parts;
  const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0);
  const dayEnd = new Date(y, m - 1, d, 23, 59, 59, 999);
  return start <= dayEnd && end >= dayStart;
}

/**
 * 헤더에 표시된 기간(FullCalendar view.currentStart ~ currentEnd, end 제외)과 일정이 겹치는지.
 * 월 뷰에서는 해당 월만 표시하고 전·익월 패딩 칸 일정은 숨길 때 사용합니다.
 */
function eventOverlapsFocusedRange(ev, rangeStart, rangeEndExclusive) {
  if ((ev._external === 'signal' && ev._signalRow?.date != null)
    || (ev._external === 'expense' && ev._expenseRow?.date != null)
    || (ev._external === 'stock-trade' && ev._stockTradeRow?.trade_date != null)) {
    const row = ev._signalRow || ev._expenseRow || ev._stockTradeRow;
    const ymd = String(row.date || row.trade_date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
    const startYmd = localYmd(rangeStart);
    const lastInclusive = new Date(rangeEndExclusive.getTime() - 1);
    const endYmd = localYmd(lastInclusive);
    if (!startYmd || !endYmd) return false;
    return ymd >= startYmd && ymd <= endYmd;
  }
  if (!ev?.starts_at) return false;
  const start = new Date(ev.starts_at);
  const end = ev.ends_at ? new Date(ev.ends_at) : start;
  return start < rangeEndExclusive && end >= rangeStart;
}

function CalendarPage() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { lang, t } = useLang();
  const isMobileCalendarUx = useMediaQuery(theme.breakpoints.down('md'));
  const { user } = useAuth();
  const { profile } = useUserProfile(user);

  const { groups, leaveGroup, deleteGroup, fetchGroupMembers, changeGroupAdmin, changeGroupPassword } = useGroups(user?.id);
  const [sidebarDefaultFilters, setSidebarDefaultFilters] = useState(readSidebarDefaultFilters);
  const [visibleGroupIds, setVisibleGroupIds] = useState([]);
  const [onlyMySchedules, setOnlyMySchedules] = useState(() => readSidebarDefaultFilters().onlyMySchedules);
  const [showAptSply, setShowAptSply] = useState(() => readSidebarDefaultFilters().showAptSply);
  const [showIpo, setShowIpo] = useState(() => readSidebarDefaultFilters().showIpo);
  const [showDartPeriodic, setShowDartPeriodic] = useState(() => readSidebarDefaultFilters().showDartPeriodic);
  const [showUsEarnings, setShowUsEarnings] = useState(() => readSidebarDefaultFilters().showUsEarnings);
  const [showFred, setShowFred] = useState(() => readSidebarDefaultFilters().showFred);
  const [showBok, setShowBok] = useState(() => readSidebarDefaultFilters().showBok);
  const [showBuySignals, setShowBuySignals] = useState(() => readSidebarDefaultFilters().showBuySignals);
  const [showUsBuySignals, setShowUsBuySignals] = useState(() => readSidebarDefaultFilters().showUsBuySignals);
  const [showCryptoBuySignals, setShowCryptoBuySignals] = useState(() => readSidebarDefaultFilters().showCryptoBuySignals);
  const [signalTypeFilters, setSignalTypeFilters] = useState(() => readSidebarDefaultFilters().signalTypeFilters);
  const [viewRange, setViewRange] = useState(() => {
    const now = new Date();
    return {
      start: new Date(now.getFullYear(), now.getMonth(), 1),
      end: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999),
    };
  });
  /** FullCalendar datesSet 이 실제 표시 범위를 알려주기 전에는 시그널을 조회하지 않는다(같은 달이 두 범위로 중복 조회되는 것 방지) */
  const [calendarRangeReady, setCalendarRangeReady] = useState(false);
  /** 그리드에 그릴 일정 범위 — FullCalendar 의 currentStart/currentEnd(표시 중인 달·주·일), end 는 배타 */
  const [focusedViewRange, setFocusedViewRange] = useState(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    return {
      start: new Date(y, m, 1),
      end: new Date(y, m + 1, 1),
    };
  });
  const [aptDetailOpen, setAptDetailOpen] = useState(false);
  const [selectedAptEvent, setSelectedAptEvent] = useState(null);
  const [ipoDetailOpen, setIpoDetailOpen] = useState(false);
  const [selectedIpoEvent, setSelectedIpoEvent] = useState(null);
  const [usEarningsDetailOpen, setUsEarningsDetailOpen] = useState(false);
  const [selectedUsEarningsEvent, setSelectedUsEarningsEvent] = useState(null);
  const [fredDetailOpen, setFredDetailOpen] = useState(false);
  const [selectedFredEvent, setSelectedFredEvent] = useState(null);
  const [signalDetailOpen, setSignalDetailOpen] = useState(false);
  const [selectedSignalEvent, setSelectedSignalEvent] = useState(null);
  const [expenseDetailOpen, setExpenseDetailOpen] = useState(false);
  const [selectedExpenseEvent, setSelectedExpenseEvent] = useState(null);
  const [stockTradeDetailOpen, setStockTradeDetailOpen] = useState(false);
  const [selectedStockTradeEvent, setSelectedStockTradeEvent] = useState(null);
  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [stockTradeDialogOpen, setStockTradeDialogOpen] = useState(false);
  /** 모바일 사이드바 */
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** 다이얼로그·시트 — selectedDate 는 dayEventsForSheet 보다 먼저 선언해야 함 */
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [detailDialogOpen, setDetailDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(null);
  const [selectedEvent, setSelectedEvent] = useState(null);
  const [dayAgendaOpen, setDayAgendaOpen] = useState(false);
  /** 내 일정 검색 팝업 */
  const [myEventSearchOpen, setMyEventSearchOpen] = useState(false);
  /** 스낵바 */
  const [snack, setSnack] = useState({ open: false, msg: '', severity: 'success' });

  const { events, createEvent, updateEvent, deleteEvent } = useEvents(user?.id, visibleGroupIds);
  /** 한국 전용 데이터(청약·공모·국내 실적·국내 매수시그널)는 한국어 모드에서만 표시 — 영어 모드는 미국·코인 위주 */
  const isKoMode = lang !== 'en';
  const showAptSplyActive = showAptSply && isKoMode;
  const showIpoActive = showIpo && isKoMode;
  const showKrEarnings = showDartPeriodic && isKoMode;
  const showKrBuySignalsActive = showBuySignals && isKoMode;
  const { events: aptSplyList, error: aptSplyError } = useRebAptSplyEvents(showAptSplyActive, viewRange);
  const { events: ipoList, error: ipoError } = useDartIpoEvents(showIpoActive, viewRange);
  const { events: dartPeriodicList, error: dartPeriodicError } = useDartPeriodicReports(showKrEarnings, viewRange);
  const { events: usEarningsList, error: usEarningsError } = useUsEarnings(showUsEarnings, viewRange);
  const {
    events: fredCalendarEvents,
    loading: fredLoading,
    error: fredError,
    syncFromFred,
  } = useFredEconomicEvents(showFred, viewRange, user?.id ?? null, lang);
  const {
    events: bokCalendarEvents,
    loading: bokLoading,
    error: bokError,
  } = useBokEconomicEvents(showBok, viewRange, lang);
  const enabledSignalTypes = useMemo(
    () => Object.entries(signalTypeFilters)
      .filter(([, checked]) => checked)
      .map(([signalType]) => signalType),
    [signalTypeFilters]
  );
  const { events: krSignalEvents, error: krSignalError } = useSignalEvents(
    showKrBuySignalsActive && calendarRangeReady, viewRange, enabledSignalTypes, KR_BUY_SIGNAL_MARKETS,
  );
  const { events: usSignalEvents, error: usSignalError } = useSignalEvents(
    showUsBuySignals && calendarRangeReady, viewRange, enabledSignalTypes, US_BUY_SIGNAL_MARKETS,
  );
  const { events: cryptoSignalEvents, error: cryptoSignalError } = useSignalEvents(
    showCryptoBuySignals && calendarRangeReady, viewRange, enabledSignalTypes, CRYPTO_MARKET_FILTER,
  );
  const signalError = (showKrBuySignalsActive ? krSignalError : null) || usSignalError || cryptoSignalError;
  const {
    stocks: todayHotSignalStocks,
    date: todayHotSignalDate,
  } = useTodayHotSignalStocks({ minSignalCount: 3, limit: 8, lang });
  const {
    calendarEvents: expenseCalendarEvents,
    error: expenseError,
    refreshExpenses,
    deleteExpense,
  } = useExpenses(user?.id ?? null, viewRange, Boolean(user?.id));
  const {
    calendarEvents: stockTradeCalendarEvents,
    error: stockTradeError,
    refreshStockTrades,
    deleteStockTrade,
  } = useStockTrades(user?.id ?? null, viewRange, Boolean(user?.id));
  const {
    byDate: dailyStockProfits,
    error: stockProfitError,
    refreshStockProfits,
  } = useStockDailyProfits(user?.id ?? null, viewRange);

  const refreshCalendar = useCallback((date) => {
    void refreshExpenses();
    void refreshStockTrades();
    void refreshStockProfits();
    if (date) {
      setSelectedDate(String(date).slice(0, 10));
      setSnack({
        open: true,
        msg: t(`${String(date).slice(0, 10)} 반영되었습니다.`, `${String(date).slice(0, 10)} updated.`),
        severity: 'success',
      });
    }
  }, [refreshExpenses, refreshStockTrades, refreshStockProfits, t]);

  const refreshCalendarFromStockTrades = useCallback(({ dates }) => {
    void refreshStockTrades();
    void refreshStockProfits();
    const first = dates?.[0];
    if (first) {
      setSelectedDate(String(first).slice(0, 10));
    }
    const dayCount = dates?.length ? dates.length : 0;
    setSnack({
      open: true,
      msg: t(
        `체결 ${dayCount}일치가 캘린더에 반영되었습니다.`,
        `Added trades for ${dayCount} day${dayCount === 1 ? '' : 's'} to the calendar.`,
      ),
      severity: 'success',
    });
  }, [refreshStockTrades, refreshStockProfits, t]);

  const calendarEvents = useMemo(() => {
    const list = [...events];
    if (user?.id) {
      list.push(...expenseCalendarEvents);
      list.push(...stockTradeCalendarEvents);
    }
    if (showAptSplyActive) list.push(...aptSplyList);
    if (showIpoActive) list.push(...ipoList);
    if (showKrEarnings) list.push(...dartPeriodicList);
    if (showUsEarnings) list.push(...usEarningsList);
    if (showFred) list.push(...fredCalendarEvents);
    if (showBok) list.push(...bokCalendarEvents);
    if (showKrBuySignalsActive) list.push(...krSignalEvents);
    if (showUsBuySignals) list.push(...usSignalEvents);
    if (showCryptoBuySignals) list.push(...cryptoSignalEvents);
    return list;
  }, [events, user?.id, expenseCalendarEvents, stockTradeCalendarEvents, aptSplyList, showAptSplyActive, ipoList, showIpoActive, dartPeriodicList, showKrEarnings, usEarningsList, showUsEarnings, showFred, fredCalendarEvents, showBok, bokCalendarEvents, showKrBuySignalsActive, krSignalEvents, showUsBuySignals, usSignalEvents, showCryptoBuySignals, cryptoSignalEvents]);

  /** 표시 중인 뷰 구간에 속하는 일정만(월 뷰에서는 해당 월만, 전·익월 칸 제외) + 공모주·청약·실적은 날짜별 요약 */
  const calendarEventsForGrid = useMemo(() => {
    const { start, end } = focusedViewRange;
    const filtered = calendarEvents.filter((ev) => eventOverlapsFocusedRange(ev, start, end));

    const summaryBuckets = {};
    const kept = [];

    for (const ev of filtered) {
      const ext = ev._external;
      let typeKey;
      if (ext === 'ipo') typeKey = 'ipo';
      else if (ext === 'dart-report') typeKey = 'dart';
      else if (ext === 'us-earnings') typeKey = 'usEarnings';
      else if (ext === 'reb-apt' || ext === 'reb-odcloud') typeKey = 'apt';
      else if (ext === 'signal') {
        /** 국내·미국·코인 모두 날짜별 요약(매수신호·🇺🇸시그널·코인 N건) */
        if (isUsBuySignalMarket(ev._signalRow?.market)) typeKey = 'us';
        else if (isCryptoBuySignalMarket(ev._signalRow?.market)) typeKey = 'crypto';
        else typeKey = 'signal';
      } else if (ext === 'expense') {
        typeKey = 'expense';
      } else if (ext === 'stock-trade') {
        typeKey = 'stock-trade';
      } else { kept.push(ev); continue; }

      let dateStr;
      if ((ext === 'signal' && ev._signalRow?.date != null)
        || (ext === 'expense' && ev._expenseRow?.date != null)
        || (ext === 'stock-trade' && ev._stockTradeRow?.trade_date != null)) {
        dateStr = String((ev._signalRow || ev._expenseRow || ev._stockTradeRow).date
          || (ev._stockTradeRow?.trade_date)).slice(0, 10);
      } else {
        const d = new Date(ev.starts_at);
        dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      const key = `${typeKey}-${dateStr}`;
      if (!summaryBuckets[key]) summaryBuckets[key] = { type: typeKey, date: dateStr, events: [] };
      summaryBuckets[key].events.push(ev);
    }

    const COLOR_MAP = {
      ipo: '#1b5e20', dart: '#0d47a1', usEarnings: '#0277bd', apt: '#0d47a1',
      signal: '#e65100', us: '#283593', crypto: '#f7931a', expense: '#c62828',
      'stock-trade': '#00695c',
    };
    const LABEL_MAP = lang === 'en'
      ? {
        ipo: 'IPO', dart: 'KR earnings', usEarnings: 'US earnings', apt: 'Subscriptions',
        signal: 'Buy signals', us: '🇺🇸 Signals', crypto: 'Crypto', expense: 'Expenses',
        'stock-trade': 'Trades',
      }
      : {
        ipo: '공모', dart: '국내 실적', usEarnings: '미국 실적', apt: '청약',
        signal: '매수신호', us: '🇺🇸시그널', crypto: '코인', expense: '지출',
        'stock-trade': '체결',
      };
    const EXT_MAP = {
      ipo: 'summary-ipo', dart: 'summary-dart', usEarnings: 'summary-us-earnings', apt: 'summary-apt',
      signal: 'summary-signal', us: 'summary-us', crypto: 'summary-crypto',
      expense: 'summary-expense',
      'stock-trade': 'summary-stock-trade',
    };

    const summaries = Object.values(summaryBuckets).map(({ type, date, events: evts }) => ({
      id: `summary-${type}-${date}`,
      title: lang === 'en' ? `${LABEL_MAP[type]} ${evts.length}` : `${LABEL_MAP[type]}${evts.length}건`,
      starts_at: `${date}T00:00:00`,
      ends_at: `${date}T23:59:59`,
      is_all_day: true,
      color: COLOR_MAP[type],
      _external: EXT_MAP[type],
      _isSummary: true,
      _summaryDate: date,
      _summaryCount: evts.length,
    }));

    return [...kept, ...summaries];
  }, [calendarEvents, focusedViewRange, lang]);

  const dayEventsForSheet = useMemo(() => {
    if (!selectedDate) return [];
    const { start, end } = focusedViewRange;
    const filterOpts = {
      visibleGroupIds,
      onlyMySchedules,
      currentUserId: user?.id ?? null,
    };
    return calendarEvents
      .filter((ev) => eventPassesSidebarCalendarFilters(ev, filterOpts))
      .filter((ev) => eventOverlapsFocusedRange(ev, start, end))
      .filter((ev) => eventOccursOnDate(ev, selectedDate))
      .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  }, [calendarEvents, selectedDate, focusedViewRange, visibleGroupIds, onlyMySchedules, user?.id]);

  /** 당일 스케줄 브라우저 알림 — 로그인 사용자만 */
  useNotifications(user?.id ? events : []);

  /** 그룹 배열 참조가 바뀌어도 ID 집합이 같으면 필터 선택을 유지하기 위한 키 */
  const myGroupIdsKey = [...groups].map((g) => g.id).sort().join(',');

  /**
   * 로그인 사용자·내 그룹 ID 집합이 바뀔 때 표시 그룹을 동기화합니다.
   * 예전에는 groups.length 만 봐서 계정 전환 후 이전 사용자의 그룹 UUID가 남아
   * 다른 사람 일정(그룹 공유)이 보일 수 있었습니다.
   * groupsLoading 은 deps 에 넣지 않습니다(로딩 종료마다 필터가 전체로 초기화되는 것 방지).
   */
  useEffect(() => {
    if (!user?.id) {
      setVisibleGroupIds([]);
      return;
    }
    setVisibleGroupIds(sidebarDefaultFilters.showAllGroups && groups.length > 0 ? groups.map((g) => g.id) : []);
  }, [user?.id, myGroupIdsKey, sidebarDefaultFilters.showAllGroups]);

  const handleSaveSidebarDefaultFilters = useCallback((nextFilters) => {
    const normalized = normalizeSidebarFilters(nextFilters);
    writeSidebarDefaultFilters(normalized);
    setSidebarDefaultFilters(normalized);
    setOnlyMySchedules(normalized.onlyMySchedules);
    setShowAptSply(normalized.showAptSply);
    setShowIpo(normalized.showIpo);
    setShowDartPeriodic(normalized.showDartPeriodic);
    setShowUsEarnings(normalized.showUsEarnings);
    setShowFred(normalized.showFred);
    setShowBok(normalized.showBok);
    setShowBuySignals(normalized.showBuySignals);
    setShowUsBuySignals(normalized.showUsBuySignals);
    setShowCryptoBuySignals(normalized.showCryptoBuySignals);
    setSignalTypeFilters(normalized.signalTypeFilters);
    setVisibleGroupIds(normalized.showAllGroups ? groups.map((g) => g.id) : []);
    setSnack({ open: true, msg: t('메뉴 기본 체크 설정을 저장했습니다.', 'Saved the default menu checks.'), severity: 'success' });
  }, [groups, t]);

  /** 그룹 필터 토글 */
  const handleToggleGroup = (groupId) => {
    setVisibleGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId]
    );
  };

  const handleToggleAll = () => {
    if (visibleGroupIds.length === groups.length) {
      setVisibleGroupIds([]);
    } else {
      setVisibleGroupIds(groups.map((g) => g.id));
    }
  };

  /** 날짜 클릭 — 모바일·비로그인: 하루 일정 시트, 로그인 데스크톱: 바로 새 일정 */
  const handleDateClick = (dateStr) => {
    setSelectedDate(dateStr);
    if (isMobileCalendarUx || !user?.id) {
      setDayAgendaOpen(true);
    } else {
      setNewDialogOpen(true);
    }
  };

  /** 일정 상세 다이얼로그 열기 */
  const openEventDetail = (ev) => {
    if (ev._isSummary) {
      setSelectedDate(ev._summaryDate);
      setDayAgendaOpen(true);
      return;
    }
    if (ev._external === 'reb-apt' || ev._external === 'reb-odcloud') {
      setSelectedAptEvent(ev);
      setAptDetailOpen(true);
      return;
    }
    if (ev._external === 'ipo' || ev._external === 'dart-report') {
      setSelectedIpoEvent(ev);
      setIpoDetailOpen(true);
      return;
    }
    if (ev._external === 'us-earnings') {
      setSelectedUsEarningsEvent(ev);
      setUsEarningsDetailOpen(true);
      return;
    }
    if (ev._external === 'fred' || ev._external === 'bok') {
      setSelectedFredEvent(ev);
      setFredDetailOpen(true);
      return;
    }
    if (ev._external === 'signal') {
      setSelectedSignalEvent(ev);
      setSignalDetailOpen(true);
      return;
    }
    if (ev._external === 'expense') {
      setSelectedExpenseEvent(ev);
      setExpenseDetailOpen(true);
      return;
    }
    if (ev._external === 'stock-trade') {
      setSelectedStockTradeEvent(ev);
      setStockTradeDetailOpen(true);
      return;
    }
    setSelectedEvent(ev);
    setDetailDialogOpen(true);
  };

  /**
   * 캘린더에서 이벤트 블록 클릭 — 모바일: 해당 날짜 시트(넓은 터치 영역),
   * 데스크톱: 기존처럼 바로 상세
   */
  const handleCalendarEventClick = (ev, clickedDateStr) => {
    if (isMobileCalendarUx) {
      let dateStr = clickedDateStr;
      if (!dateStr && ev.starts_at) {
        const d = new Date(ev.starts_at);
        dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      if (dateStr) {
        setSelectedDate(dateStr);
        setDayAgendaOpen(true);
      } else {
        openEventDetail(ev);
      }
      return;
    }
    openEventDetail(ev);
  };

  const handleDayAgendaNewEvent = () => {
    if (!user?.id) {
      setDayAgendaOpen(false);
      navigate('/login');
      return;
    }
    setDayAgendaOpen(false);
    setNewDialogOpen(true);
  };

  const handleDayAgendaPickEvent = (ev) => {
    setDayAgendaOpen(false);
    openEventDetail(ev);
  };

  const handleDatesSet = useCallback((info) => {
    setCalendarRangeReady(true);
    setViewRange({ start: info.start, end: info.end });
    const vs = info.view;
    setFocusedViewRange({
      start: vs.currentStart,
      end: vs.currentEnd,
    });
  }, []);

  useEffect(() => {
    if (showAptSplyActive && aptSplyError) {
      setSnack({ open: true, msg: t(`청약 API: ${aptSplyError}`, `Subscriptions API: ${aptSplyError}`), severity: 'error' });
    }
  }, [showAptSplyActive, aptSplyError, t]);

  useEffect(() => {
    if (showIpoActive && ipoError) {
      setSnack({ open: true, msg: t(`공모(DART): ${ipoError}`, `IPO (DART): ${ipoError}`), severity: 'error' });
    }
  }, [showIpoActive, ipoError, t]);

  useEffect(() => {
    if (showKrEarnings && dartPeriodicError) {
      setSnack({ open: true, msg: t(`국내 실적(DART): ${dartPeriodicError}`, `KR earnings (DART): ${dartPeriodicError}`), severity: 'warning' });
    }
  }, [showKrEarnings, dartPeriodicError, t]);

  useEffect(() => {
    if (showUsEarnings && usEarningsError) {
      setSnack({ open: true, msg: t(`미국 실적: ${usEarningsError}`, `US earnings: ${usEarningsError}`), severity: 'warning' });
    }
  }, [showUsEarnings, usEarningsError, t]);

  useEffect(() => {
    if (user?.id && stockProfitError) {
      setSnack({ open: true, msg: t(`주식 수익 조회: ${stockProfitError}`, `Stock P&L: ${stockProfitError}`), severity: 'warning' });
    }
  }, [user?.id, stockProfitError, t]);

  useEffect(() => {
    if (user?.id && expenseError) {
      setSnack({ open: true, msg: t(`지출 조회: ${expenseError}`, `Expenses: ${expenseError}`), severity: 'warning' });
    }
  }, [user?.id, expenseError, t]);

  useEffect(() => {
    if (user?.id && stockTradeError) {
      setSnack({ open: true, msg: t(`체결 조회: ${stockTradeError}`, `Trades: ${stockTradeError}`), severity: 'warning' });
    }
  }, [user?.id, stockTradeError, t]);

  useEffect(() => {
    if (showFred && fredError) {
      setSnack({ open: true, msg: t(`FRED 일정: ${fredError}`, `FRED events: ${fredError}`), severity: 'error' });
    }
  }, [showFred, fredError, t]);

  useEffect(() => {
    if (showBok && bokError) {
      setSnack({ open: true, msg: t(`한국은행 일정: ${bokError}`, `BOK events: ${bokError}`), severity: 'error' });
    }
  }, [showBok, bokError, t]);

  useEffect(() => {
    if (signalError) {
      setSnack({ open: true, msg: t(`시그널 일정: ${signalError}`, `Signals: ${signalError}`), severity: 'error' });
    }
  }, [signalError, t]);

  const handleFredSync = useCallback(async () => {
    if (!user?.id) {
      setSnack({ open: true, msg: t('로그인 후 동기화할 수 있습니다.', 'Log in to sync.'), severity: 'error' });
      return;
    }
    const { error } = await syncFromFred();
    if (error) {
      setSnack({
        open: true,
        msg: t(`FRED 동기화 실패: ${error.message || String(error)}`, `FRED sync failed: ${error.message || String(error)}`),
        severity: 'error',
      });
    } else {
      setSnack({ open: true, msg: t('거시지표 일정을 동기화했습니다.', 'Macro events synced.'), severity: 'success' });
    }
  }, [user?.id, syncFromFred, t]);

  /** 이벤트 저장 */
  const handleSaveEvent = async (eventData, groupIds, targetUserId = null) => {
    const { error } = await createEvent(eventData, groupIds, targetUserId);
    if (error) {
      const detail = error.message ? ` (${String(error.message).slice(0, 120)}${String(error.message).length > 120 ? '…' : ''})` : '';
      setSnack({ open: true, msg: t(`일정 저장 중 오류가 발생했습니다.${detail}`, `Failed to save the event.${detail}`), severity: 'error' });
    } else {
      setSnack({ open: true, msg: t('일정이 저장되었습니다!', 'Event saved!'), severity: 'success' });
    }
  };

  /** 관리자 그룹 ID 목록 */
  const adminGroupIds = groups.filter((g) => g.myRole === 'admin').map((g) => g.id);

  /** 이벤트에 대한 관리자 여부 확인 */
  const isAdminOfEvent = (event) => {
    if (!event) return false;
    const isOwner = event.creator_id === user?.id;
    if (isOwner) return false;
    return (event.event_visibility || []).some((v) => adminGroupIds.includes(v.group_id));
  };

  /** 이벤트 수정 */
  const handleUpdateEvent = async (eventData, groupIds) => {
    if (!selectedEvent) return;
    const { error } = await updateEvent(selectedEvent.id, eventData, groupIds, isAdminOfEvent(selectedEvent));
    if (error) {
      const detail = error.message ? ` (${String(error.message).slice(0, 120)}${String(error.message).length > 120 ? '…' : ''})` : '';
      setSnack({ open: true, msg: t(`일정 수정 중 오류가 발생했습니다.${detail}`, `Failed to update the event.${detail}`), severity: 'error' });
    } else {
      setSnack({ open: true, msg: t('일정이 수정되었습니다!', 'Event updated!'), severity: 'success' });
      setSelectedEvent(null);
    }
  };

  /** 이벤트 삭제 */
  const handleDeleteEvent = async (eventId) => {
    const targetEvent = events.find((e) => e.id === eventId);
    const { error } = await deleteEvent(eventId, isAdminOfEvent(targetEvent));
    if (error) {
      setSnack({ open: true, msg: t('일정 삭제 중 오류가 발생했습니다.', 'Failed to delete the event.'), severity: 'error' });
    } else {
      setSnack({ open: true, msg: t('일정이 삭제되었습니다.', 'Event deleted.'), severity: 'success' });
    }
  };

  /** 수정 다이얼로그 열기 */
  const handleOpenEditDialog = (event) => {
    setSelectedEvent(event);
    setEditDialogOpen(true);
  };

  const handleDeleteExpense = async (expenseId) => {
    const { error } = await deleteExpense(expenseId);
    if (error) {
      setSnack({ open: true, msg: t(`지출 삭제 실패: ${error.message || error}`, `Failed to delete expense: ${error.message || error}`), severity: 'error' });
      throw error;
    }
    setSelectedExpenseEvent(null);
    setSnack({ open: true, msg: t('지출 기록을 삭제했습니다.', 'Expense deleted.'), severity: 'success' });
  };

  const handleDeleteStockTrade = async (tradeId) => {
    const { error } = await deleteStockTrade(tradeId);
    if (error) {
      setSnack({ open: true, msg: t(`체결 삭제 실패: ${error.message || error}`, `Failed to delete trade: ${error.message || error}`), severity: 'error' });
      throw error;
    }
    setSelectedStockTradeEvent(null);
    void refreshStockProfits();
    setSnack({ open: true, msg: t('체결 기록을 삭제했습니다.', 'Trade deleted.'), severity: 'success' });
  };

  return (
    <Box sx={{
      width: '100%',
      minHeight: '100vh',
      display: 'flex',
      flexDirection: 'column',
      bgcolor: 'background.default',
    }}>
      <Navbar profile={profile} onMenuClick={() => setSidebarOpen(true)} showLangToggle />

      <Box sx={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        <Sidebar
          groups={groups}
          visibleGroupIds={visibleGroupIds}
          onToggleGroup={handleToggleGroup}
          onToggleAll={handleToggleAll}
          onlyMySchedules={onlyMySchedules}
          onOnlyMySchedulesChange={setOnlyMySchedules}
          showAptSply={showAptSply}
          onShowAptSplyChange={setShowAptSply}
          showIpo={showIpo}
          onShowIpoChange={setShowIpo}
          showDartPeriodic={showDartPeriodic}
          onShowDartPeriodicChange={setShowDartPeriodic}
          showUsEarnings={showUsEarnings}
          onShowUsEarningsChange={setShowUsEarnings}
          showFred={showFred}
          onShowFredChange={setShowFred}
          showBok={showBok}
          onShowBokChange={setShowBok}
          showBuySignals={showBuySignals}
          onShowBuySignalsChange={setShowBuySignals}
          showUsBuySignals={showUsBuySignals}
          onShowUsBuySignalsChange={setShowUsBuySignals}
          showCryptoBuySignals={showCryptoBuySignals}
          onShowCryptoBuySignalsChange={setShowCryptoBuySignals}
          signalTypeFilters={signalTypeFilters}
          onSignalTypeFiltersChange={setSignalTypeFilters}
          defaultFilters={sidebarDefaultFilters}
          onDefaultFiltersSave={handleSaveSidebarDefaultFilters}
          mobileOpen={sidebarOpen}
          onMobileClose={() => setSidebarOpen(false)}
          onFetchGroupMembers={fetchGroupMembers}
          onLeaveGroup={leaveGroup}
          onDeleteGroup={deleteGroup}
          onChangeAdmin={changeGroupAdmin}
          onChangePassword={changeGroupPassword}
          isGuest={!user}
        />

        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <Box
            sx={{
              px: { xs: 0.75, md: 0.5 },
              pt: { xs: 1, md: 0.75 },
              pb: 0.5,
              bgcolor: 'background.default',
              borderBottom: '1px solid',
              borderColor: 'divider',
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              flexWrap: 'wrap',
            }}
          >
            <TodayHotSignalBanner
              stocks={todayHotSignalStocks}
              date={todayHotSignalDate}
            />
            <Button
              component={Link}
              to={withLang('/chart-tool', lang)}
              variant="contained"
              size="small"
              startIcon={<CandlestickChartIcon />}
              aria-label={t('차트분석기', 'Chart Tool')}
              sx={{ fontWeight: 700, textTransform: 'none', borderRadius: 2, flexShrink: 0 }}
            >
              {t('차트분석기', 'Chart Tool')}
            </Button>
            {/* 모바일: 헤더(상단 버튼 줄) 안에서 KO | EN 전환 — 데스크톱은 Navbar 우측 토글 */}
            <Box sx={{ display: { xs: 'inline-flex', md: 'none' }, ml: 'auto' }}>
              <LangToggle />
            </Box>
            {user?.id && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<ShowChartIcon />}
                onClick={() => setStockTradeDialogOpen(true)}
                aria-label={t('체결 등록', 'Add Trade')}
              >
                {t('체결 등록', 'Add Trade')}
              </Button>
            )}
            {user?.id && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<ReceiptIcon />}
                onClick={() => setReceiptDialogOpen(true)}
                aria-label={t('영수증 등록', 'Add Receipt')}
              >
                {t('영수증 등록', 'Add Receipt')}
              </Button>
            )}
            {user?.id && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<SearchIcon />}
                onClick={() => setMyEventSearchOpen(true)}
                aria-label={t('일정 검색', 'Search Events')}
              >
                {t('일정검색', 'Search')}
              </Button>
            )}
            {user?.id && (
              <Button
                variant="outlined"
                size="small"
                color="secondary"
                onClick={() => void handleFredSync()}
                disabled={fredLoading || bokLoading}
                aria-label={t('FRED 거시지표 동기화', 'Sync FRED macro events')}
              >
                {fredLoading ? t('동기화 중…', 'Syncing…') : t('거시지표 동기화', 'Sync Macros')}
              </Button>
            )}
          </Box>
          <CalendarView
            events={calendarEventsForGrid}
            groups={groups}
            visibleGroupIds={visibleGroupIds}
            onDateClick={handleDateClick}
            onEventClick={handleCalendarEventClick}
            onlyMySchedules={onlyMySchedules}
            currentUserId={user?.id ?? null}
            onDatesSet={handleDatesSet}
            dailyStockProfits={user?.id ? dailyStockProfits : null}
          />
        </Box>
      </Box>

      <DayAgendaDialog
        open={dayAgendaOpen}
        onClose={() => setDayAgendaOpen(false)}
        dateStr={selectedDate}
        dayEvents={dayEventsForSheet}
        groups={groups}
        onNewEvent={handleDayAgendaNewEvent}
        onEventPick={handleDayAgendaPickEvent}
        newEventButtonLabel={user?.id ? t('새 일정 추가', 'Add Event') : t('로그인하고 일정 추가', 'Log in to add event')}
      />

      <MyEventSearchDialog
        open={myEventSearchOpen}
        onClose={() => setMyEventSearchOpen(false)}
        events={calendarEvents}
        userId={user?.id ?? null}
        visibleGroupIds={visibleGroupIds}
        onlyMySchedules={onlyMySchedules}
        onPickEvent={openEventDetail}
      />

      {/* 새 일정 다이얼로그 */}
      <EventDialog
        open={newDialogOpen}
        onClose={() => setNewDialogOpen(false)}
        onSave={handleSaveEvent}
        groups={groups}
        defaultDate={selectedDate}
        editEvent={null}
        adminGroups={adminGroupIds.map((id) => groups.find((g) => g.id === id)).filter(Boolean)}
        onFetchMembers={fetchGroupMembers}
      />

      {/* 일정 상세 다이얼로그 */}
      <ExternalAptEventDialog
        open={aptDetailOpen}
        onClose={() => { setAptDetailOpen(false); setSelectedAptEvent(null); }}
        event={selectedAptEvent}
      />

      <ExternalIpoEventDialog
        open={ipoDetailOpen}
        onClose={() => { setIpoDetailOpen(false); setSelectedIpoEvent(null); }}
        event={selectedIpoEvent}
      />

      <ExternalUsEarningsEventDialog
        open={usEarningsDetailOpen}
        onClose={() => { setUsEarningsDetailOpen(false); setSelectedUsEarningsEvent(null); }}
        event={selectedUsEarningsEvent}
      />

      <ExternalFredEventDialog
        open={fredDetailOpen}
        onClose={() => { setFredDetailOpen(false); setSelectedFredEvent(null); }}
        event={selectedFredEvent}
      />
      <ExternalSignalEventDialog
        open={signalDetailOpen}
        onClose={() => { setSignalDetailOpen(false); setSelectedSignalEvent(null); }}
        event={selectedSignalEvent}
      />
      <ExternalExpenseEventDialog
        open={expenseDetailOpen}
        onClose={() => { setExpenseDetailOpen(false); setSelectedExpenseEvent(null); }}
        event={selectedExpenseEvent}
        onDelete={handleDeleteExpense}
      />
      <ExternalStockTradeEventDialog
        open={stockTradeDetailOpen}
        onClose={() => { setStockTradeDetailOpen(false); setSelectedStockTradeEvent(null); }}
        event={selectedStockTradeEvent}
        onDelete={handleDeleteStockTrade}
      />

      <Dialog
        open={receiptDialogOpen}
        onClose={() => setReceiptDialogOpen(false)}
        fullWidth
        maxWidth="md"
        PaperProps={{ sx: { borderRadius: 2 } }}
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1 }}>
          <span>{t('영수증 등록', 'Add Receipt')}</span>
          <IconButton onClick={() => setReceiptDialogOpen(false)} aria-label={t('닫기', 'Close')} size="small">
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {receiptDialogOpen && (
            <ReceiptUploader
              onSaved={(data) => {
                refreshCalendar(data.date);
                setReceiptDialogOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={stockTradeDialogOpen}
        onClose={() => setStockTradeDialogOpen(false)}
        fullWidth
        maxWidth="lg"
        PaperProps={{ sx: { borderRadius: 2 } }}
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1 }}>
          <span>{t('체결 등록', 'Add Trade')}</span>
          <IconButton onClick={() => setStockTradeDialogOpen(false)} aria-label={t('닫기', 'Close')} size="small">
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {stockTradeDialogOpen && (
            <StockUploader
              onSaved={(result) => {
                refreshCalendarFromStockTrades(result);
                setStockTradeDialogOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <EventDetailDialog
        open={detailDialogOpen}
        onClose={() => setDetailDialogOpen(false)}
        onEdit={handleOpenEditDialog}
        onDelete={handleDeleteEvent}
        event={selectedEvent}
        groups={groups}
        currentUserId={user?.id}
        adminGroupIds={adminGroupIds}
        onShowMessage={(msg, severity) => setSnack({
          open: true,
          msg,
          severity: severity === 'success' ? 'success' : 'error',
        })}
      />

      {/* 일정 수정 다이얼로그 */}
      <EventDialog
        open={editDialogOpen}
        onClose={() => { setEditDialogOpen(false); setSelectedEvent(null); }}
        onSave={handleUpdateEvent}
        groups={groups}
        defaultDate={null}
        editEvent={selectedEvent}
      />

      {/* 스낵바 */}
      <Snackbar
        open={snack.open}
        autoHideDuration={3000}
        onClose={() => setSnack((prev) => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
      >
        <Alert severity={snack.severity} sx={{ borderRadius: 2 }}>{snack.msg}</Alert>
      </Snackbar>
    </Box>
  );
}

export default CalendarPage;
