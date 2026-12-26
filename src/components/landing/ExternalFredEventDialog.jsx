import { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, IconButton, Typography, Box, Divider, Button, Stack,
} from '@mui/material';
import { Close, OpenInNew } from '@mui/icons-material';
import { supabase } from '../../lib/supabase';
import { useLang } from '../../i18n/langContext';
import {
  hasKorean,
  localizeBokIndicatorLabel,
  localizeBokSourceLabel,
  localizeBokSourceName,
  localizeBokTitle,
  localizeEcosItemHint,
  localizeEcosUnit,
} from '../../i18n/eventLabels';

function todayLocalYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 네이버 통합검색 — `query`로 열면 검색창·결과에 동일 검색어가 반영됩니다. */
function naverSearchUrl(query) {
  const q = String(query || '').trim();
  if (!q) return null;
  const u = new URL('https://search.naver.com/search.naver');
  u.searchParams.set('where', 'nexearch');
  u.searchParams.set('sm', 'top_hty');
  u.searchParams.set('ie', 'utf8');
  u.searchParams.set('query', q);
  return u.toString();
}

/** moneyplan.ai.kr — 국제수지 해설 글 (퍼센트 인코딩 경로는 404 → UTF-8 슬러그 사용) */
const MONEYPLAN_INTL_BALANCE_ARTICLE_URL =
  'https://moneyplan.ai.kr/국제수지-의미와-시사점-및-26년2월-지표분석/';

function isBokInternationalBalanceRelease(row) {
  if (!row || typeof row !== 'object') return false;
  const raw = String(row.raw_calendar_title || '');
  const display = String(row.title || '');
  return raw.includes('국제수지') || display.includes('국제수지');
}

/** moneyplan.ai.kr — 통화 및 유동성(M2) 해설 */
const MONEYPLAN_M2_LIQUIDITY_ARTICLE_URL = 'https://moneyplan.ai.kr/23-2/';

function isBokCurrencyLiquidityRelease(row) {
  if (!row || typeof row !== 'object') return false;
  if (row.category_code === 'BOK_M2') return true;
  const raw = String(row.raw_calendar_title || '');
  const display = String(row.title || '');
  const hay = `${raw} ${display}`;
  return hay.includes('통화 및 유동성') || hay.includes('통화및 유동성');
}

/**
 * FRED·ISM·FOMC·한국은행 외부 거시 일정 읽기 전용 상세
 */
function ExternalFredEventDialog({ open, onClose, event }) {
  const { lang, t } = useLang();
  const row = event?._fredRow;
  const isBok = event?._external === 'bok';

  const [ecosSnap, setEcosSnap] = useState(null);
  const [ecosErr, setEcosErr] = useState(null);
  const [ecosLoading, setEcosLoading] = useState(false);

  useEffect(() => {
    if (!open || !isBok || !row?.category_code || !row?.release_date) {
      setEcosSnap(null);
      setEcosErr(null);
      setEcosLoading(false);
      return;
    }
    if (row.release_date > todayLocalYmd()) {
      setEcosSnap(null);
      setEcosErr(null);
      setEcosLoading(false);
      return;
    }

    let cancelled = false;
    setEcosLoading(true);
    setEcosErr(null);

    void supabase.functions
      .invoke('fetch-bok-ecos-latest', {
        body: { category_code: row.category_code, release_date: row.release_date },
      })
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          setEcosSnap(null);
          setEcosErr(error.message || String(error));
          return;
        }
        if (data && typeof data === 'object' && data.ok) {
          setEcosSnap(data);
          setEcosErr(null);
        } else if (data && typeof data === 'object' && data.error === 'missing_bok_ecos_key') {
          setEcosSnap(null);
          setEcosErr(
            t(
              '수치 자동 조회를 쓰려면 Supabase Secrets에 BOK_ECOS_API_KEY(한국은행 Open API 인증키)를 등록해야 합니다.',
              'Register BOK_ECOS_API_KEY (Bank of Korea Open API key) in Supabase Secrets to enable automatic value lookup.',
            ),
          );
        } else {
          setEcosSnap(null);
          setEcosErr(
            (data && typeof data === 'object' && data.error)
              ? String(data.error)
              : t(
                'ECOS에서 값을 가져오지 못했습니다. 아래 통계표 링크에서 확인해 주세요.',
                'Could not load the value from ECOS. Check the statistical table link below.',
              ),
          );
        }
      })
      .catch((e) => {
        if (!cancelled) setEcosErr(e?.message || String(e));
      })
      .finally(() => {
        if (!cancelled) setEcosLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, isBok, row?.category_code, row?.release_date, t]);

  if (!row) return null;

  const formatRange = () => {
    if (!event.starts_at) return '';
    const loc = lang === 'en' ? 'en-US' : 'ko-KR';
    if (event.is_all_day) {
      return new Date(event.starts_at).toLocaleDateString(loc, {
        year: 'numeric', month: 'long', day: 'numeric',
      });
    }
    return new Date(event.starts_at).toLocaleString(loc);
  };

  /** 금통위·휴장일·만기일: 수치가 없는 일정이라 설명과 출처만 표시 */
  if (event._external === 'market') {
    return (
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
        <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pb: 1 }}>
          <Typography fontWeight={700} sx={{ flex: 1, minWidth: 0, pr: 1 }}>{row.title}</Typography>
          <IconButton onClick={onClose} size="small" aria-label={t('닫기', 'Close')}><Close /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{formatRange()}</Typography>
          <Typography variant="body2" sx={{ mb: 2, lineHeight: 1.6 }}>{row.description}</Typography>
          <Button
            component="a"
            href={row.source_url}
            target="_blank"
            rel="noopener noreferrer"
            endIcon={<OpenInNew />}
            variant="outlined"
            size="small"
          >
            {t(`${row.source_name} 공식 일정`, `${row.source_name} official schedule`)}
          </Button>
        </DialogContent>
      </Dialog>
    );
  }

  const isFredSource = !isBok && !row.source_url;
  const seriesUrl = isFredSource && row.series_id
    ? `https://fred.stlouisfed.org/series/${encodeURIComponent(row.series_id)}`
    : null;
  const releaseUrl = isFredSource && row.release_id
    ? `https://fred.stlouisfed.org/release?rid=${encodeURIComponent(row.release_id)}`
    : null;
  const legacySourceUrl = row.source_url || seriesUrl;
  const hasActualValue = row.actual_value != null && String(row.actual_value).trim() !== '';
  const isReleased = hasActualValue || row.status === 'released';

  const calendarUrl = row.calendar_url || (isBok ? row.source_url : null);
  const indicatorUrl = row.indicator_url || (row.ecos_stat_code
    ? `https://ecos.bok.or.kr/#/SearchStat/${encodeURIComponent(row.ecos_stat_code)}`
    : null);
  const extraMaterialUrl = isBok && row.source_url && calendarUrl && row.source_url !== calendarUrl
    ? row.source_url
    : null;

  const bokSearchQuery = isBok && row.title
    ? (lang === 'en'
      ? `${String(row.title).replace(/\s+/g, ' ').trim()} Bank of Korea`
      : `한국은행 ${String(row.title).replace(/\s+/g, ' ').trim()}`)
    : null;
  const bokNaverSearchUrl = bokSearchQuery ? naverSearchUrl(bokSearchQuery) : null;
  const showMoneyplanIntlBalance = isBok && isBokInternationalBalanceRelease(row);
  const showMoneyplanM2Liquidity = isBok && isBokCurrencyLiquidityRelease(row);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={700} sx={{ pr: 1 }}>
            {isBok ? localizeBokTitle(row.title, lang) : row.title}
            {row.regionFlag ? ` ${row.regionFlag}` : ''}
          </Typography>
        </Box>
        <IconButton onClick={onClose} size="small" aria-label={t('닫기', 'Close')}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ maxHeight: { xs: '80vh', sm: 520 }, overflow: 'auto' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{formatRange()}</Typography>
        <Divider sx={{ my: 1 }} />
        <Typography variant="overline" color="primary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>{t('지표·발표', 'Indicator · Release')}</Typography>
        <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{isFredSource ? 'FRED series_id' : t('자료 출처', 'Source')}</Typography>
            <Typography variant="body2">
              {isFredSource
                ? (row.series_id || '—')
                : (isBok
                  ? localizeBokSourceName(row.source_name || row.series_id, lang)
                  : (row.source_name || row.series_id || '—'))}
            </Typography>
          </Box>
          {isBok && row.ecos_stat_code && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('ECOS 통계표코드', 'ECOS table code')}</Typography>
              <Typography variant="body2">{row.ecos_stat_code}</Typography>
            </Box>
          )}
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('예정·발표일 (릴리스 기준)', 'Scheduled / release date')}</Typography>
            <Typography variant="body2">{row.release_date || '—'}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('상태', 'Status')}</Typography>
            <Typography variant="body2">
              {isFredSource
                ? (hasActualValue ? t('발표 후 FRED 값 반영됨', 'FRED value updated after release') : t('발표 전/대기', 'Pending release'))
                : (isReleased ? t('발표 후 공식 자료 확인 가능', 'Official data available after release') : t('발표 전/대기', 'Pending release'))}
            </Typography>
          </Box>
          {row.meeting_dates && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('회의 일정', 'Meeting dates')}</Typography>
              <Typography variant="body2">{row.meeting_dates}</Typography>
              {row.meeting_note && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {row.meeting_note}
                </Typography>
              )}
            </Box>
          )}
          {row.observation_date && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('관측치 기준일', 'Observation date')}</Typography>
              <Typography variant="body2">{row.observation_date}</Typography>
            </Box>
          )}
          {hasActualValue && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('값 (FRED)', 'Value (FRED)')}</Typography>
              <Typography variant="body2" fontWeight={600}>{row.actual_value}</Typography>
            </Box>
          )}
          {row.previous_value != null && String(row.previous_value).trim() !== '' && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('이전 관측 (동기화 시점)', 'Previous observation (at sync)')}</Typography>
              <Typography variant="body2">{row.previous_value}</Typography>
            </Box>
          )}
          {isBok && ecosLoading && (
            <Typography variant="body2" color="text.secondary">{t('ECOS에서 최근 수치를 불러오는 중…', 'Loading the latest value from ECOS…')}</Typography>
          )}
          {isBok && !ecosLoading && ecosSnap?.data_value != null && String(ecosSnap.data_value).trim() !== '' && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{t('ECOS 조회 시계열 (해당 구간 최종 시점)', 'ECOS series (latest point in period)')}</Typography>
              <Typography variant="body2" fontWeight={600}>
                {ecosSnap.data_value}
                {(() => {
                  const unit = localizeEcosUnit(ecosSnap.unit_name, lang);
                  return unit ? ` ${unit}` : '';
                })()}
              </Typography>
              {ecosSnap.time && (
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                  {t('시점: ', 'Period: ')}{ecosSnap.time}
                  {(() => {
                    const hint = localizeEcosItemHint(ecosSnap.item_hint, lang);
                    return hint ? ` · ${hint}` : '';
                  })()}
                </Typography>
              )}
            </Box>
          )}
          {isBok && !ecosLoading && ecosErr && row.release_date <= todayLocalYmd() && (
            <Typography variant="caption" color="warning.main" sx={{ display: 'block', lineHeight: 1.5 }}>
              {lang === 'en' && hasKorean(ecosErr)
                ? t(
                  'ECOS에서 값을 가져오지 못했습니다. 아래 통계표 링크에서 확인해 주세요.',
                  'Could not load the value from ECOS. Check the statistical table link below.',
                )
                : ecosErr}
            </Typography>
          )}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, lineHeight: 1.5 }}>
          {isFredSource
            ? t(
              '발표 전에는 릴리스 일정만 표시하고, 발표 후에는 FRED 시계열에서 최신 관측치를 채웁니다. 공식 수치·개정은 아래 FRED 자료 URL에서 확인하세요.',
              'Before release, only the release schedule is shown; after release, the latest observation from the FRED series is filled in. Check official figures and revisions at the FRED link below.',
            )
            : isBok
              ? t(
                'ECOS 링크는 통계표 화면으로만 이동하는 경우가 많습니다. 최신 보도자료·표는 「네이버 검색」으로 바로 찾거나, 아래 ECOS·공표 일정·보도 링크를 함께 이용하세요.',
                'ECOS links often open only the statistical table. Find the latest press release or table directly with Naver Search, or use the ECOS, release calendar, and press links below.',
              )
              : t(
                '발표 일정은 공식 공표일정을 기준으로 표시합니다. 실제 수치·개정은 아래 공식 자료에서 확인하세요.',
                'Release dates follow official schedules. Check actual figures and revisions in the official sources below.',
              )}
        </Typography>
        <Box sx={{ mt: 2, display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {isBok && (bokNaverSearchUrl || showMoneyplanIntlBalance || showMoneyplanM2Liquidity) && (
            <Stack spacing={1} sx={{ minWidth: 0 }}>
              {(bokNaverSearchUrl || showMoneyplanIntlBalance) && (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                  {bokNaverSearchUrl && (
                    <Button
                      component="a"
                      href={bokNaverSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      endIcon={<OpenInNew />}
                      variant="contained"
                      color="primary"
                      size="small"
                    >
                      {t('네이버 검색 (자료 찾기)', 'Search Naver')}
                    </Button>
                  )}
                  {showMoneyplanIntlBalance && (
                    <Button
                      component="a"
                      href={MONEYPLAN_INTL_BALANCE_ARTICLE_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      endIcon={<OpenInNew />}
                      variant="outlined"
                      color="secondary"
                      size="small"
                    >
                      {t('국제수지 의미와 시사점', 'Balance of Payments explainer')}
                    </Button>
                  )}
                </Box>
              )}
              {showMoneyplanM2Liquidity && (
                <Button
                  component="a"
                  href={MONEYPLAN_M2_LIQUIDITY_ARTICLE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  endIcon={<OpenInNew />}
                  variant="outlined"
                  color="secondary"
                  size="small"
                  sx={{ alignSelf: 'flex-start' }}
                >
                  {t('통화및 유동성 자료&시사점', 'Money & Liquidity explainer')}
                </Button>
              )}
            </Stack>
          )}
          {isBok && indicatorUrl && (
            <Button
              component="a"
              href={indicatorUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew />}
              variant="outlined"
              color="primary"
              size="small"
            >
              {isBok
                ? localizeBokIndicatorLabel(row.indicator_label, lang)
                : (row.indicator_label || t('ECOS 통계표·시계열', 'ECOS table / series'))}
            </Button>
          )}
          {isBok && calendarUrl && (
            <Button
              component="a"
              href={calendarUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew />}
              variant="outlined"
              size="small"
            >
              {t('공표 일정표', 'Release calendar')}
            </Button>
          )}
          {isBok && extraMaterialUrl && (
            <Button
              component="a"
              href={extraMaterialUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew />}
              variant="outlined"
              size="small"
            >
              {isBok
                ? (localizeBokSourceLabel(row.source_label, lang) || t('보도·첨부 자료', 'Press / attachment'))
                : (row.source_label || t('보도·첨부 자료', 'Press / attachment'))}
            </Button>
          )}
          {!isBok && legacySourceUrl && (
            <Button
              component="a"
              href={legacySourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew />}
              variant="outlined"
              size="small"
            >
              {row.source_label || t('FRED 시리즈 자료', 'FRED series data')}
            </Button>
          )}
          {!isBok && releaseUrl && (
            <Button
              component="a"
              href={releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              endIcon={<OpenInNew />}
              variant="outlined"
              size="small"
            >
              {t('FRED 발표 캘린더', 'FRED release calendar')}
            </Button>
          )}
        </Box>
      </DialogContent>
    </Dialog>
  );
}

export default ExternalFredEventDialog;
