import {
  Dialog, DialogTitle, DialogContent, IconButton, Typography, Box, Divider, Paper, Button, Chip,
} from '@mui/material';
import { Close, OpenInNew } from '@mui/icons-material';
import { useLang } from '../../i18n/langContext';
import { formatUsdCompact, formatUsdSigned } from '../../utils/usEarningsApi';

/**
 * 미국 기업 실적발표(US Earnings) 읽기 전용 상세
 * 원천: Nasdaq Earnings Calendar (발표 시점 BMO/AMC·EPS 컨센서스·회계분기·시가총액)
 */
function ExternalUsEarningsEventDialog({ open, onClose, event }) {
  const { lang, t } = useLang();
  const row = event?._earningsRow;
  if (!event || !row) return null;

  const timingLabel = row.time === 'BMO'
    ? t('장 시작 전 (BMO)', 'Before market open (BMO)')
    : row.time === 'AMC'
      ? t('장 마감 후 (AMC)', 'After market close (AMC)')
      : t('시간 미정', 'Time not announced');

  const epsText = formatUsdSigned(row.epsForecast) || row.epsForecastRaw || t('자료 없음', 'N/A');
  const lastYearEps = formatUsdSigned(row.lastYearEPS) || row.lastYearEPSRaw || null;
  const marketCap = formatUsdCompact(row.marketCapUsd);

  const formatDate = () => {
    if (!event.starts_at) return '';
    const d = new Date(event.starts_at);
    const loc = lang === 'en' ? 'en-US' : 'ko-KR';
    return d.toLocaleDateString(loc, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  };

  const rows = [
    { label: t('회사명', 'Company'), value: row.name },
    { label: t('티커', 'Ticker'), value: row.symbol },
    { label: t('발표일', 'Report date'), value: formatDate() },
    { label: t('발표 시점', 'Timing'), value: timingLabel },
    {
      label: t('EPS 예상(컨센서스)', 'EPS estimate (consensus)'),
      value: row.noOfEsts != null
        ? t(`${epsText} · 추정 ${row.noOfEsts}건`, `${epsText} · ${row.noOfEsts} estimates`)
        : epsText,
    },
    {
      label: t('발표 EPS', 'Reported EPS'),
      value: row.epsActual != null
        ? `${formatUsdSigned(row.epsActual) || row.epsActualRaw}${row.surprisePct != null ? t(` · 서프라이즈 ${row.surprisePct > 0 ? '+' : ''}${row.surprisePct}%`, ` · surprise ${row.surprisePct > 0 ? '+' : ''}${row.surprisePct}%`) : ''}`
        : null,
    },
    { label: t('회계 분기 말', 'Fiscal quarter ending'), value: row.fiscalQuarterEnding },
    { label: t('시가총액', 'Market cap'), value: marketCap },
    {
      label: t('전년 동기 EPS', 'Prior-year EPS'),
      value: lastYearEps
        ? (row.lastYearReportDate ? `${lastYearEps} (${row.lastYearReportDate})` : lastYearEps)
        : null,
    },
  ].filter((r) => r.value != null && String(r.value).trim() !== '');

  const nasdaqUrl = `https://www.nasdaq.com/market-activity/stocks/${encodeURIComponent(String(row.symbol).toLowerCase())}/earnings`;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={700} sx={{ pr: 1 }}>
            {row.name || row.symbol}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.25, flexWrap: 'wrap' }}>
            <Typography variant="caption" color="primary" fontWeight={700}>
              {t('미국 실적발표', 'US earnings')}
            </Typography>
            <Chip label={row.symbol} size="small" sx={{ height: 20, fontSize: '0.7rem', fontWeight: 700 }} />
          </Box>
        </Box>
        <IconButton onClick={onClose} size="small" aria-label={t('닫기', 'Close')}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ maxHeight: { xs: '80vh', sm: 560 }, overflow: 'auto' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{formatDate()}</Typography>
        <Paper variant="outlined" sx={{ p: 1.5, bgcolor: (th) => (th.palette.mode === 'dark' ? 'action.hover' : 'grey.50') }}>
          {rows.map(({ label, value }) => (
            <Box key={label} sx={{ mb: 1, '&:last-child': { mb: 0 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{label}</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{value}</Typography>
            </Box>
          ))}
        </Paper>
        <Divider sx={{ my: 1.5 }} />
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', lineHeight: 1.5 }}>
          {t(
            '일정·EPS 예상치는 나스닥 실적 캘린더 기준이며 기업 발표에 따라 변경될 수 있습니다.',
            'Dates and EPS estimates come from the Nasdaq earnings calendar and may change.',
          )}
        </Typography>
        <Box sx={{ mt: 2 }}>
          <Button
            component="a"
            href={nasdaqUrl}
            target="_blank"
            rel="noopener noreferrer"
            variant="contained"
            fullWidth
            startIcon={<OpenInNew />}
          >
            {t('나스닥에서 보기', 'View on Nasdaq')}
          </Button>
        </Box>
      </DialogContent>
    </Dialog>
  );
}

export default ExternalUsEarningsEventDialog;
