import { useMemo, useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  List,
  ListItemButton,
  ListItemText,
  Typography,
  Box,
  InputAdornment,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { eventPassesSidebarCalendarFilters } from '../../utils/calendarEventFilters';
import { useLang } from '../../i18n/langContext';
import { localizeSignalCategory, localizeSignalItemName, localizeSignalStockName } from '../../i18n/signalLabels';
import { localizeKrCompanyName } from '../../i18n/krCompanies';
import { localizeDartReportName } from '../../i18n/eventLabels';

function formatEventDateLine(ev, lang = 'ko') {
  if (!ev?.starts_at) return '';
  const d = new Date(ev.starts_at);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  if (ev.is_all_day) return `${y}-${m}-${day} ${lang === 'en' ? '(All day)' : '(종일)'}`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

function displayEventTitle(ev, lang = 'ko') {
  if (lang === 'en' && ev?._external === 'signal' && ev._signalRow) {
    const row = ev._signalRow;
    const stock = localizeSignalStockName(row, 'en');
    const prefix = String(row.market || '').startsWith('CRYPTO_') ? '🪙 ' : (['SP500', 'NASDAQ'].includes(String(row.market || '').trim()) ? '🇺🇸 ' : '');
    const category = localizeSignalCategory(row.signal_category || '시그널', 'en');
    const multi = Array.isArray(ev._signalMergedRows) && ev._signalMergedRows.length > 1;
    const signalName = multi ? '' : ` ${localizeSignalItemName(row.signal_type, row.signal_name, 'en')}`;
    return `${prefix}[${category}] ${stock}${signalName}`;
  }
  if (lang === 'en' && (ev?._external === 'dart-report' || ev?._external === 'ipo')) {
    const raw = ev._dartRaw || {};
    const name = localizeKrCompanyName(ev.title, raw.stock_code, 'en');
    if (ev._external === 'dart-report' && raw.report_nm) {
      return `${name} — ${localizeDartReportName(raw.report_nm, 'en')}`;
    }
    return name || ev.title || '';
  }
  return ev.title || (lang === 'en' ? '(Untitled)' : '(제목 없음)');
}

/** 제목·장소·메모 외에 공모·청약·시그널 등 원시 필드 일부를 합쳐 검색에 사용 */
function buildEventSearchBlob(ev) {
  const chunks = [ev.title, ev.location, ev.memo];
  const dart = ev._dartRaw;
  if (dart && typeof dart === 'object') {
    chunks.push(dart.report_nm, dart.corp_name, dart.flr_nm, dart.stock_code, dart.rcept_no);
  }
  const earn = ev._earningsRow;
  if (earn && typeof earn === 'object') {
    chunks.push(earn.symbol, earn.name, earn.date, earn.fiscalQuarterEnding);
  }
  const reb = ev._rebRaw;
  if (reb && typeof reb === 'object') {
    chunks.push(
      reb.HSMP_NM,
      reb.HOUSE_NM,
      reb.PBLANC_NM,
      reb.CTPRVN_NM,
      reb.SIGNGU_NM,
      reb.BIZ_NM,
      reb.SPLY_BIZ_NM,
      reb.SUBSCRPT_CLAS_NM,
      reb.aptNm,
      reb.houseNm,
      reb.pblancNm,
    );
  }
  const fred = ev._fredRow;
  if (fred && typeof fred === 'object') {
    chunks.push(fred.series_id, fred.title);
  }
  const sig = ev._signalRow;
  if (sig && typeof sig === 'object') {
    chunks.push(sig.code, sig.name, sig.signal_type, sig.signal_name, sig.market);
  }
  if (Array.isArray(ev._signalMergedRows)) {
    for (const r of ev._signalMergedRows) {
      if (r && typeof r === 'object') {
        chunks.push(r.signal_type, r.signal_name);
      }
    }
  }
  return chunks.filter(Boolean).join(' ').toLowerCase();
}

/**
 * 캘린더에 올라온 일정 전부(내 일정·그룹 공유·청약·공모·거시지표·매수시그널 등)를 검색.
 * `events`는 CalendarPage 의 `calendarEvents`와 같이 그리드에 합쳐지기 직전 목록을 넘깁니다.
 * 사이드바 규칙(`eventPassesSidebarCalendarFilters`)은 달력과 동일하게 적용합니다.
 */
export default function MyEventSearchDialog({
  open,
  onClose,
  events,
  userId,
  visibleGroupIds = [],
  onlyMySchedules = false,
  onPickEvent,
}) {
  const { lang, t } = useLang();
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!open) setQ('');
  }, [open]);

  const filterOpts = useMemo(() => ({
    visibleGroupIds,
    onlyMySchedules,
    currentUserId: userId,
  }), [visibleGroupIds, onlyMySchedules, userId]);

  const results = useMemo(() => {
    if (!userId) return [];
    const trimmed = q.trim().toLowerCase();
    if (!trimmed) return [];
    return events
      .filter((ev) => eventPassesSidebarCalendarFilters(ev, filterOpts))
      .filter((ev) => buildEventSearchBlob(ev).includes(trimmed))
      .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  }, [events, userId, q, filterOpts]);

  const handlePick = (ev) => {
    onPickEvent(ev);
    onClose();
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="my-event-search-title">
      <DialogTitle id="my-event-search-title">
        {t('일정 검색', 'Search Events')}
      </DialogTitle>
      <DialogContent sx={{ pt: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t(
            '내 일정·그룹 공유 일정뿐 아니라, 사이드바에서 켜 둔 청약·공모주·실적·거시지표·매수 시그널 등도 검색합니다. 다른 그룹에만 공유된 타인 일정은 목록에 포함되지 않습니다. 검색 대상 데이터는 현재 캘린더가 불러온 기간 안에 한정됩니다.',
            'Searches your events, group-shared events, and the subscriptions, IPOs, earnings, macro data, and buy signals enabled in the sidebar. Events shared only with other groups are excluded. Search covers only the period loaded in the calendar.',
          )}
        </Typography>
        <TextField
          autoFocus
          fullWidth
          size="small"
          placeholder={t('제목·기업명·지역·종목코드 등 검색', 'Search title, company, region, ticker...')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          slotProps={{
            input: {
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" color="action" aria-hidden />
                </InputAdornment>
              ),
            },
          }}
          sx={{ mb: 2 }}
        />
        {!q.trim() ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            {t('검색어를 입력하면 목록이 표시됩니다.', 'Type a keyword to see results.')}
          </Typography>
        ) : results.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
            {t('일치하는 일정이 없습니다.', 'No matching events.')}
          </Typography>
        ) : (
          <List dense disablePadding sx={{ maxHeight: { xs: '50vh', sm: 360 }, overflow: 'auto' }}>
            {results.map((ev) => (
              <ListItemButton key={ev.id} onClick={() => handlePick(ev)} alignItems="flex-start">
                <ListItemText
                  primary={displayEventTitle(ev, lang)}
                  secondary={
                    <Box component="span" sx={{ display: 'block' }}>
                      <Typography component="span" variant="caption" color="text.secondary" display="block">
                        {formatEventDateLine(ev, lang)}
                        {ev.location ? ` · ${ev.location}` : ''}
                        {ev._external === 'reb-apt' || ev._external === 'reb-odcloud' ? ` · ${t('청약', 'Subscription')}` : null}
                        {ev._external === 'ipo' ? ` · ${t('공모', 'IPO')}` : null}
                        {ev._external === 'dart-report' ? ` · ${t('공시', 'Filing')}` : null}
                        {ev._external === 'fred' || ev._external === 'bok' ? ` · ${t('거시', 'Macro')}` : null}
                        {ev._external === 'market' ? ` · ${t('증시 일정', 'Market')}` : null}
                        {ev._external === 'signal' ? ` · ${t('시그널', 'Signal')}` : null}
                        {ev.creator_id && ev.creator_id !== userId ? (
                          ` · ${t('공유', 'Shared')}${ev.creatorNickname ? ` · ${ev.creatorNickname}` : ''}`
                        ) : null}
                      </Typography>
                    </Box>
                  }
                />
              </ListItemButton>
            ))}
          </List>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} color="inherit">
          {t('닫기', 'Close')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
