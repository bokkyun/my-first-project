import {
  Box,
  Chip,
  Paper,
  Typography,
} from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import { useLang } from '../../i18n/langContext';
import { localizeSignalItemName } from '../../i18n/signalLabels';
import { buySignalMarketLabel } from '../../constants/buySignalMarkets';

function formatKoreanDate(ymd, lang = 'ko') {
  const fallback = lang === 'en' ? 'Today' : '오늘';
  if (!ymd || typeof ymd !== 'string') return fallback;
  const [, month, day] = ymd.split('-');
  if (!month || !day) return fallback;
  if (lang === 'en') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[Number(month) - 1] || month} ${Number(day)}`;
  }
  return `${Number(month)}월 ${Number(day)}일`;
}

function signalPreview(signals, lang = 'ko') {
  const names = (signals || [])
    .map((signal) => (lang === 'en'
      ? localizeSignalItemName(signal.type, signal.name, 'en')
      : (signal.name || signal.type)))
    .filter(Boolean);
  if (names.length <= 2) return names.join(', ');
  if (lang === 'en') return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
  return `${names.slice(0, 2).join(', ')} 외 ${names.length - 2}개`;
}

function TodayHotSignalBanner({ stocks, date }) {
  const { lang, t } = useLang();
  if (!Array.isArray(stocks) || stocks.length === 0) return null;

  return (
    <Paper
      elevation={0}
      sx={{
        width: '100%',
        border: '1px solid',
        borderColor: 'warning.light',
        bgcolor: '#fff8e1',
        borderRadius: 2,
        px: { xs: 1.25, md: 1.5 },
        py: { xs: 1, md: 1.1 },
      }}
    >
      <Box sx={{
        display: 'flex',
        alignItems: { xs: 'flex-start', md: 'center' },
        gap: 1,
        flexDirection: { xs: 'column', md: 'row' },
      }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexShrink: 0 }}>
          <TrendingUpIcon color="warning" fontSize="small" />
          <Typography variant="subtitle2" fontWeight={800} color="warning.dark">
            {formatKoreanDate(date, lang)} {t('매수 시그널 3개 이상', '· 3+ buy signals')}
          </Typography>
        </Box>

        <Box sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 0.75,
          minWidth: 0,
        }}
        >
          {stocks.map((stock) => (
            <Chip
              key={stock.code || stock.name}
              size="small"
              color="warning"
              variant="outlined"
              label={`${stock.name}${stock.market ? ` · ${buySignalMarketLabel(stock.market, lang)}` : ''} ${stock.signalCount}${t('개', ' signals')}`}
              title={signalPreview(stock.signals, lang)}
              sx={{
                bgcolor: 'rgba(255,255,255,0.72)',
                fontWeight: 700,
                maxWidth: { xs: '100%', sm: 260 },
                '& .MuiChip-label': {
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                },
              }}
            />
          ))}
        </Box>
      </Box>

      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: 'block', mt: 0.75, lineHeight: 1.35 }}
      >
        {stocks.slice(0, 3).map((stock) => `${stock.name}: ${signalPreview(stock.signals, lang)}`).join(' / ')}
      </Typography>
    </Paper>
  );
}

export default TodayHotSignalBanner;
