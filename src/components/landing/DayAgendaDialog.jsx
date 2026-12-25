import { useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Typography,
  Box,
  Button,
  List,
  ListItemButton,
  ListItemText,
  Divider,
  Chip,
} from '@mui/material';
import { Close, ChevronRight } from '@mui/icons-material';
import {
  buySignalMarketChipStyle,
  buySignalMarketLabel,
  isCryptoBuySignalMarket,
  isKrBuySignalMarket,
  isUsBuySignalMarket,
} from '../../constants/buySignalMarkets';
import { useLang } from '../../i18n/langContext';
import { localizeSignalCategory, localizeSignalName, localizeSignalStockName } from '../../i18n/signalLabels';
import { localizeDartReportName } from '../../i18n/eventLabels';
import { localizeKrCompanyName } from '../../i18n/krCompanies';

const SUMMARY_TYPES = {
  ipo:    { label: '공모주', labelEn: 'IPO', color: '#1b5e20', match: (ev) => ev._external === 'ipo' },
  apt:    { label: '아파트청약', labelEn: 'Subscriptions', color: '#0d47a1', match: (ev) => ev._external === 'reb-apt' || ev._external === 'reb-odcloud' },
  dart:   { label: '국내 실적발표', labelEn: 'KR earnings', color: '#1565c0', match: (ev) => ev._external === 'dart-report' },
  usEarnings: { label: '미국 실적발표', labelEn: 'US earnings', color: '#0277bd', match: (ev) => ev._external === 'us-earnings' },
  signal: {
    label: '매수신호',
    labelEn: 'KR signals',
    color: '#e65100',
    match: (ev) => ev._external === 'signal' && isKrBuySignalMarket(ev._signalRow?.market),
  },
  us: {
    label: '🇺🇸 시그널',
    labelEn: '🇺🇸 Signals',
    color: '#283593',
    match: (ev) => ev._external === 'signal' && isUsBuySignalMarket(ev._signalRow?.market),
  },
  crypto: {
    label: '코인',
    labelEn: 'Crypto',
    color: '#f7931a',
    match: (ev) => ev._external === 'signal' && isCryptoBuySignalMarket(ev._signalRow?.market),
  },
  expense: {
    label: '지출',
    labelEn: 'Expenses',
    color: '#c62828',
    match: (ev) => ev._external === 'expense',
  },
  stockTrade: {
    label: '체결',
    labelEn: 'Trades',
    color: '#00695c',
    match: (ev) => ev._external === 'stock-trade',
  },
};

const SIGNAL_CATEGORIES = [
  { key: '프라이스액션', label: '프라이스액션(눌림목)', labelEn: 'Price Action (Pullback)', color: '#9333ea' },
  { key: '추세',   label: '추세지표',   labelEn: 'Trend Indicators',   color: '#1976d2' },
  { key: '모멘텀', label: '모멘텀지표', labelEn: 'Momentum Indicators', color: '#2e7d32' },
  { key: '볼린저', label: '볼린저밴드', labelEn: 'Bollinger Bands',     color: '#6a1b9a' },
];

function formatDayTitle(dateStr, lang = 'ko') {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateStr;
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(lang === 'en' ? 'en-US' : 'ko-KR', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

function formatEventSubtitle(ev, lang = 'ko') {
  if (ev.is_all_day) return lang === 'en' ? 'All day' : '종일';
  const s = new Date(ev.starts_at);
  const e = ev.ends_at ? new Date(ev.ends_at) : s;
  const opt = { hour: '2-digit', minute: '2-digit' };
  const loc = lang === 'en' ? 'en-US' : 'ko-KR';
  return `${s.toLocaleTimeString(loc, opt)} ~ ${e.toLocaleTimeString(loc, opt)}`;
}

function displayTitle(ev) {
  return String(ev.title || '').replace(/^(📈|🏢|📊|📅|📋)\s*/u, '');
}

function SummaryListItem({ color, label, count, onClick, lang = 'ko' }) {
  const countText = lang === 'en' ? `${count}` : `${count}건`;
  return (
    <ListItemButton
      onClick={onClick}
      sx={{ borderRadius: 1, mb: 0.75, border: '1px solid', borderColor: 'divider', alignItems: 'center', pl: 1, py: 1.25 }}
    >
      <Box sx={{ width: 4, alignSelf: 'stretch', minHeight: 40, borderRadius: 1, bgcolor: color, mr: 1.25, flexShrink: 0 }} />
      <ListItemText
        primary={lang === 'en' ? `${label} · ${count}` : `${label} ${count}건`}
        primaryTypographyProps={{ fontWeight: 700, fontSize: '0.95rem' }}
      />
      <Chip label={countText} size="small" sx={{ bgcolor: color, color: '#fff', fontWeight: 700, mr: 0.5 }} />
      <ChevronRight sx={{ color: 'text.secondary', fontSize: 20 }} />
    </ListItemButton>
  );
}

/**
 * 날짜 셀 탭 시: 새 일정 + 해당 날짜 일정 목록 (모바일 터치용)
 * 공모주·아파트청약·실적발표·매수신호는 요약 표시
 * 매수신호는 프라이스액션(눌림목)/추세지표/모멘텀지표/볼린저밴드로 펼쳐짐
 */
function DayAgendaDialog({
  open,
  onClose,
  dateStr,
  dayEvents,
  groups,
  onNewEvent,
  onEventPick,
  newEventButtonLabel = '새 일정 추가',
}) {
  const { lang, t } = useLang();
  const [subType, setSubType] = useState(null);
  const [signalCategory, setSignalCategory] = useState(null);

  const colorFor = (ev) => {
    if (ev.color) return ev.color;
    const shared = (ev.event_visibility || []).map((v) => v.group_id);
    const g = groups.find((x) => shared.includes(x.id));
    return g?.color || '#1976d2';
  };

  const summaryBuckets = {};
  const normalEvents = [];

  for (const ev of dayEvents) {
    let matched = false;
    for (const [key, cfg] of Object.entries(SUMMARY_TYPES)) {
      if (cfg.match(ev)) {
        if (!summaryBuckets[key]) summaryBuckets[key] = [];
        summaryBuckets[key].push(ev);
        matched = true;
        break;
      }
    }
    if (!matched) normalEvents.push(ev);
  }

  const summaryItems = Object.entries(SUMMARY_TYPES)
    .filter(([key]) => summaryBuckets[key]?.length > 0)
    .map(([key, cfg]) => ({
      key,
      label: lang === 'en' ? (cfg.labelEn || cfg.label) : cfg.label,
      color: cfg.color,
      count: summaryBuckets[key].length,
      events: summaryBuckets[key],
    }));

  const hasAny = normalEvents.length > 0 || summaryItems.length > 0;

  const handleClose = () => {
    onClose();
    setTimeout(() => { setSubType(null); setSignalCategory(null); }, 200);
  };

  const handleSubClose = () => {
    setSubType(null);
    setSignalCategory(null);
  };

  const subInfo = subType ? SUMMARY_TYPES[subType] : null;
  const subEvents = subType ? (summaryBuckets[subType] || []) : [];

  // 매수신호 카테고리별 분류
  const signalByCategory = {};
  for (const ev of subEvents) {
    const cat = ev._signalRow?.signal_category || '기타';
    if (!signalByCategory[cat]) signalByCategory[cat] = [];
    signalByCategory[cat].push(ev);
  }

  // 선택된 카테고리 정보 — 목록에 없는 카테고리(기타 등)도 누락되지 않게 함께 만든다
  const allCategoryDefs = [
    ...SIGNAL_CATEGORIES,
    ...Object.keys(signalByCategory)
      .filter((k) => !SIGNAL_CATEGORIES.some((c) => c.key === k))
      .map((k) => ({
        key: k,
        label: k,
        labelEn: localizeSignalCategory(k, 'en') || 'Other',
        color: '#455a64',
      })),
  ];
  const activeCatInfo = allCategoryDefs.find((c) => c.key === signalCategory);
  const categoryEvents = signalCategory ? (signalByCategory[signalCategory] || []) : [];
  const catLabel = (c) => (lang === 'en' ? (c.labelEn || c.label) : c.label);
  const countLabel = (n) => (lang === 'en' ? `${n} item${n === 1 ? '' : 's'}` : `${n}건`);

  return (
    <>
      {/* ── 레벨 1: 날짜별 일정 목록 ── */}
      <Dialog open={open} onClose={handleClose} fullWidth maxWidth="sm" PaperProps={{ sx: { borderRadius: 2 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 1 }}>
          <Typography variant="h6" component="span" fontWeight={700}>
            {formatDayTitle(dateStr, lang)}
          </Typography>
          <IconButton onClick={handleClose} aria-label={t('닫기', 'Close')} size="small"><Close /></IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ pt: 2, pb: 2 }}>
          <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>{t('일정등록', 'Add Event')}</Typography>
          <Button fullWidth variant="contained" size="medium" onClick={onNewEvent} sx={{ mb: 2, py: 1.1 }}>
            {newEventButtonLabel}
          </Button>
          <Divider sx={{ my: 2 }} />
          <Typography variant="body2" fontWeight={600} color="text.primary" sx={{ mb: 1 }}>{t('등록된 일정', 'Events on this day')}</Typography>
          {!hasAny ? (
            <Typography color="text.secondary" sx={{ py: 1.5 }}>{t('표시된 일정이 없습니다.', 'No events to show.')}</Typography>
          ) : (
            <List disablePadding>
              {summaryItems.map((item) => (
                <SummaryListItem
                  key={item.key}
                  color={item.color}
                  label={item.label}
                  count={item.count}
                  lang={lang}
                  onClick={() => setSubType(item.key)}
                />
              ))}
              {normalEvents.map((ev) => (
                <ListItemButton
                  key={ev.id}
                  onClick={() => onEventPick(ev)}
                  sx={{ borderRadius: 1, mb: 0.75, border: '1px solid', borderColor: 'divider', alignItems: 'flex-start', pl: 1, py: 1.25 }}
                >
                  <Box sx={{ width: 4, alignSelf: 'stretch', minHeight: 40, borderRadius: 1, bgcolor: colorFor(ev), mr: 1.25, flexShrink: 0 }} />
                  <ListItemText
                    primary={displayTitle(ev)}
                    secondary={formatEventSubtitle(ev, lang)}
                    primaryTypographyProps={{ fontWeight: 600, fontSize: '0.95rem' }}
                    secondaryTypographyProps={{ fontSize: '0.8rem' }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </DialogContent>
      </Dialog>

      {/* ── 레벨 2: 공모주/청약/실적 개별 목록 OR 매수신호 카테고리 목록 ── */}
      <Dialog open={!!subType} onClose={handleSubClose} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden' } }}>
        {/* 컬러 헤더 */}
        <Box sx={{ bgcolor: subInfo?.color || '#455a64', px: 2.5, pt: 2, pb: 1.75, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box>
            <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.8)', fontWeight: 600, letterSpacing: 0.5 }}>
              {subInfo ? (lang === 'en' ? (subInfo.labelEn || subInfo.label) : subInfo.label) : ''}
            </Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: '#fff', lineHeight: 1.2 }}>
              {countLabel(subEvents.length)}
            </Typography>
          </Box>
          <IconButton onClick={handleSubClose} size="small" aria-label={t('닫기', 'Close')}
            sx={{ color: 'rgba(255,255,255,0.8)', '&:hover': { color: '#fff', bgcolor: 'rgba(255,255,255,0.15)' } }}>
            <Close fontSize="small" />
          </IconButton>
        </Box>
        <DialogContent sx={{ pt: 1.5, pb: 2, px: 1.5 }}>
          {subType === 'signal' || subType === 'us' || subType === 'crypto' ? (
            /* 매수신호·미국·코인: 카테고리별 요약 */
            <List disablePadding>
              {allCategoryDefs.filter((c) => signalByCategory[c.key]?.length > 0).map((c) => (
                <SummaryListItem
                  key={c.key}
                  color={c.color}
                  label={catLabel(c)}
                  count={signalByCategory[c.key].length}
                  lang={lang}
                  onClick={() => setSignalCategory(c.key)}
                />
              ))}
            </List>
          ) : subType === 'expense' ? (
            <List disablePadding>
              {subEvents.map((ev) => {
                const row = ev._expenseRow;
                return (
                  <ListItemButton
                    key={ev.id}
                    onClick={() => { handleSubClose(); onEventPick(ev); }}
                    sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, py: 1.25,
                      '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: subInfo?.color || '#c62828', mr: 1.5, flexShrink: 0 }} />
                    <ListItemText
                      primary={row?.merchant || displayTitle(ev)}
                      secondary={lang === 'en'
                        ? `₩${Number(row?.amount || 0).toLocaleString()} · ${row?.category || 'Other'}`
                        : `${Number(row?.amount || 0).toLocaleString()}원 · ${row?.category || '기타'}`}
                      primaryTypographyProps={{ fontWeight: 600, fontSize: '0.9rem' }}
                      secondaryTypographyProps={{ fontSize: '0.78rem', color: 'text.secondary' }}
                    />
                  </ListItemButton>
                );
              })}
            </List>
          ) : subType === 'stockTrade' ? (
            <List disablePadding>
              {subEvents.map((ev) => {
                const row = ev._stockTradeRow;
                const isBuy = row?.trade_type === 'buy';
                return (
                  <ListItemButton
                    key={ev.id}
                    onClick={() => { handleSubClose(); onEventPick(ev); }}
                    sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, py: 1.25,
                      '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: subInfo?.color || '#00695c', mr: 1.5, flexShrink: 0 }} />
                    <ListItemText
                      primary={row?.stock_name || row?.ticker || displayTitle(ev)}
                      secondary={lang === 'en'
                        ? `${isBuy ? 'Buy' : 'Sell'} · ${Number(row?.quantity || 0).toLocaleString()} shares`
                        : `${isBuy ? '매수' : '매도'} · ${Number(row?.quantity || 0).toLocaleString()}주`}
                      primaryTypographyProps={{ fontWeight: 600, fontSize: '0.9rem' }}
                      secondaryTypographyProps={{ fontSize: '0.78rem', color: 'text.secondary' }}
                    />
                  </ListItemButton>
                );
              })}
            </List>
          ) : subType === 'usEarnings' ? (
            <List disablePadding>
              {subEvents.map((ev) => {
                const r = ev._earningsRow || {};
                const timing = r.time === 'BMO'
                  ? t('장 시작 전', 'Pre-market')
                  : r.time === 'AMC'
                    ? t('장 마감 후', 'After-hours')
                    : t('시간 미정', 'Time TBD');
                const eps = Number.isFinite(Number(r.epsForecast)) && r.epsForecast != null
                  ? `${Number(r.epsForecast) < 0 ? '-' : ''}$${Math.abs(Number(r.epsForecast)).toFixed(2)}`
                  : null;
                return (
                  <ListItemButton
                    key={ev.id}
                    onClick={() => { handleSubClose(); onEventPick(ev); }}
                    sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, py: 1.25,
                      '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: subInfo?.color || '#0277bd', mr: 1.5, flexShrink: 0 }} />
                    <ListItemText
                      primary={r.name || displayTitle(ev)}
                      secondary={[r.symbol, timing, eps ? `${lang === 'en' ? 'EPS est.' : 'EPS 예상'} ${eps}` : null].filter(Boolean).join(' · ')}
                      primaryTypographyProps={{ fontWeight: 600, fontSize: '0.9rem' }}
                      secondaryTypographyProps={{ fontSize: '0.78rem', color: 'text.secondary' }}
                    />
                  </ListItemButton>
                );
              })}
            </List>
          ) : subType === 'dart' ? (
            <List disablePadding>
              {subEvents.map((ev) => {
                const raw = ev._dartRaw || {};
                const reportNm = lang === 'en'
                  ? localizeDartReportName(raw.report_nm, 'en')
                  : String(raw.report_nm || '').trim();
                const primary = lang === 'en'
                  ? localizeKrCompanyName(ev.title, raw.stock_code, 'en')
                  : displayTitle(ev);
                return (
                  <ListItemButton
                    key={ev.id}
                    onClick={() => { handleSubClose(); onEventPick(ev); }}
                    sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, py: 1.25,
                      '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: subInfo?.color || '#1565c0', mr: 1.5, flexShrink: 0 }} />
                    <ListItemText
                      primary={primary}
                      secondary={[lang === 'en' ? null : raw.stock_code, reportNm].filter(Boolean).join(' · ')}
                      primaryTypographyProps={{ fontWeight: 600, fontSize: '0.9rem' }}
                      secondaryTypographyProps={{ fontSize: '0.78rem', color: 'text.secondary' }}
                    />
                  </ListItemButton>
                );
              })}
            </List>
          ) : subEvents.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 1.5, px: 1 }}>{t('항목이 없습니다.', 'No items.')}</Typography>
          ) : (
            <List disablePadding>
              {subEvents.map((ev) => (
                <ListItemButton
                  key={ev.id}
                  onClick={() => { handleSubClose(); onEventPick(ev); }}
                  sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, py: 1.25,
                    '&:hover': { bgcolor: 'action.hover' } }}
                >
                  <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: subInfo?.color || '#1976d2', mr: 1.5, flexShrink: 0 }} />
                  <ListItemText
                    primary={lang === 'en' && ev._external === 'ipo'
                      ? localizeKrCompanyName(ev.title, ev._dartRaw?.stock_code, 'en')
                      : displayTitle(ev)}
                    secondary={formatEventSubtitle(ev, lang)}
                    primaryTypographyProps={{ fontWeight: 600, fontSize: '0.9rem' }}
                    secondaryTypographyProps={{ fontSize: '0.78rem', color: 'text.secondary' }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </DialogContent>
      </Dialog>

      {/* ── 레벨 3: 매수신호 카테고리 내 개별 종목 ── */}
      <Dialog open={!!signalCategory} onClose={() => setSignalCategory(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: 3, overflow: 'hidden' } }}>
        {/* 컬러 헤더 */}
        <Box sx={{ bgcolor: activeCatInfo?.color || '#e65100', px: 2.5, pt: 2, pb: 1.75, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box>
            <Typography variant="caption" sx={{ color: 'rgba(255,255,255,0.8)', fontWeight: 600, letterSpacing: 0.5 }}>
              {activeCatInfo ? catLabel(activeCatInfo) : ''}
            </Typography>
            <Typography variant="h6" fontWeight={700} sx={{ color: '#fff', lineHeight: 1.2 }}>
              {countLabel(categoryEvents.length)}
            </Typography>
          </Box>
          <IconButton onClick={() => setSignalCategory(null)} size="small" aria-label={t('닫기', 'Close')}
            sx={{ color: 'rgba(255,255,255,0.8)', '&:hover': { color: '#fff', bgcolor: 'rgba(255,255,255,0.15)' } }}>
            <Close fontSize="small" />
          </IconButton>
        </Box>
        <DialogContent sx={{ pt: 1.5, pb: 2, px: 1.5 }}>
          {categoryEvents.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 1.5, px: 1 }}>{t('항목이 없습니다.', 'No items.')}</Typography>
          ) : (
            <List disablePadding>
              {categoryEvents.map((ev) => {
                const row = ev._signalRow;
                const marketLabel = buySignalMarketLabel(row?.market, lang);
                const marketStyle = buySignalMarketChipStyle(row?.market);
                const indicators = Array.isArray(ev._signalIndicatorLabels) && ev._signalIndicatorLabels.length > 0
                  ? ev._signalIndicatorLabels
                  : [row?.signal_name || row?.signal_type].filter(Boolean);
                return (
                  <ListItemButton
                    key={ev.id}
                    onClick={() => { setSignalCategory(null); handleSubClose(); onEventPick(ev); }}
                    sx={{ borderRadius: 1.5, mb: 0.5, alignItems: 'flex-start', pl: 1.25, pr: 1, py: 1.25,
                      '&:hover': { bgcolor: 'action.hover' } }}
                  >
                    <Box sx={{ width: 3, alignSelf: 'stretch', minHeight: 36, borderRadius: 2, bgcolor: activeCatInfo?.color || '#e65100', mr: 1.5, flexShrink: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography fontWeight={700} fontSize="0.9rem" noWrap>
                        {localizeSignalStockName(row, lang) || displayTitle(ev)}
                      </Typography>
                      {indicators.map((line, i) => (
                        <Typography key={`${i}-${line}`} variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.45 }}>
                          {localizeSignalName(line, lang)}
                        </Typography>
                      ))}
                    </Box>
                    {row?.market && (
                      <Chip label={marketLabel} size="small"
                        sx={{ ml: 1, height: 20, fontSize: '0.7rem', fontWeight: 700,
                          ...marketStyle, flexShrink: 0 }} />
                    )}
                  </ListItemButton>
                );
              })}
            </List>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export default DayAgendaDialog;
