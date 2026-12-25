import {
  Dialog, DialogTitle, DialogContent, IconButton, Typography, Box, Divider, Paper, Button,
} from '@mui/material';
import { Close, OpenInNew } from '@mui/icons-material';
import { useLang } from '../../i18n/langContext';
import { localizeDartKind, localizeDartReportName } from '../../i18n/eventLabels';
import { localizeKrCompanyName } from '../../i18n/krCompanies';

const LABELS = {
  corp_name: '기업명',
  flr_nm: '제출인',
  report_nm: '보고서명',
  rcept_dt: '접수일(공시제출일)',
  rcept_no: '접수번호',
  stock_code: '종목코드',
  corp_cls: '시장 구분',
  corp_code: '고유번호',
  rm: '비고',
};

const LABELS_EN = {
  corp_name: 'Company',
  flr_nm: 'Filer',
  report_nm: 'Report',
  rcept_dt: 'Filed date',
  rcept_no: 'Receipt No.',
  stock_code: 'Ticker',
  corp_cls: 'Market',
  corp_code: 'Corp code',
  rm: 'Note',
};

const CORP_CLS_EN = {
  Y: 'KOSPI',
  K: 'KOSDAQ',
  N: 'KONEX',
  E: 'ETC',
};

const DART_RM_EN = {
  정: 'Amended',
  철: 'Withdrawn',
  유: 'Kept',
};

/**
 * Open DART 공시 읽기 전용 상세 (공모주·사업/분기/잠정실적 등 list.json 동일 필드)
 */
function ExternalIpoEventDialog({ open, onClose, event }) {
  const { lang, t } = useLang();
  if (!event || !event._dartRaw) return null;
  const raw = event._dartRaw;
  const reportKind = event._dartReportKind;
  const reportKindLabel = lang === 'en' ? localizeDartKind(reportKind, 'en') : reportKind;
  const labels = lang === 'en' ? LABELS_EN : LABELS;

  const rows = Object.entries(LABELS)
    .map(([k]) => {
      const v = raw[k];
      if (v == null || String(v).trim() === '') return null;
      let value = String(v);
      if (lang === 'en') {
        if (k === 'corp_name') value = localizeKrCompanyName(value, raw.stock_code, 'en');
        else if (k === 'report_nm') value = localizeDartReportName(value, 'en');
        else if (k === 'flr_nm') value = localizeKrCompanyName(value, '', 'en');
        else if (k === 'corp_cls') value = CORP_CLS_EN[value] || value;
        else if (k === 'rm') value = DART_RM_EN[value.trim()] || value;
      }
      return { k, label: labels[k], v: value };
    })
    .filter(Boolean);

  const rceptNo = raw.rcept_no != null && String(raw.rcept_no).trim() !== ''
    ? String(raw.rcept_no).trim()
    : null;
  const dartViewerUrl = rceptNo
    ? `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${encodeURIComponent(rceptNo)}`
    : null;

  const formatRange = () => {
    if (!event.starts_at) return '';
    const loc = lang === 'en' ? 'en-US' : 'ko-KR';
    if (event.is_all_day) {
      const a = new Date(event.starts_at).toLocaleDateString(loc, {
        year: 'numeric', month: 'long', day: 'numeric',
      });
      return a;
    }
    return new Date(event.starts_at).toLocaleString(loc);
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 3 } }}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography fontWeight={700} sx={{ pr: 1 }}>
            {lang === 'en'
              ? localizeKrCompanyName(event.title || raw.corp_name, raw.stock_code, 'en') || t('Filing', 'Filing')
              : (event.title || raw.corp_name || t('공시', 'Filing'))}
          </Typography>
          {reportKind && (
            <Typography variant="caption" color="primary" fontWeight={700} display="block" sx={{ mt: 0.25 }}>
              {reportKindLabel}
            </Typography>
          )}
        </Box>
        <IconButton onClick={onClose} size="small" aria-label={t('닫기', 'Close')}><Close /></IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ maxHeight: { xs: '80vh', sm: 560 }, overflow: 'auto' }}>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{formatRange()}</Typography>
        <Divider sx={{ my: 1 }} />
          <Typography variant="overline" color="primary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
            {reportKind ? t('정기·수시 공시', 'Regulatory Filing') : t('공시 정보', 'Filing Details')}
          </Typography>
        <Paper variant="outlined" sx={{ mt: 0.5, p: 1.5, bgcolor: (t) => (t.palette.mode === 'dark' ? 'action.hover' : 'grey.50') }}>
          {rows.map(({ k, label, v }) => (
            <Box key={k} sx={{ mb: 1, '&:last-child': { mb: 0 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>{label}</Typography>
              <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{v}</Typography>
            </Box>
          ))}
        </Paper>
        {dartViewerUrl && (
          <Box sx={{ mt: 2 }}>
            <Button
              component="a"
              href={dartViewerUrl}
              target="_blank"
              rel="noopener noreferrer"
              variant="contained"
              color="success"
              fullWidth
              startIcon={<OpenInNew />}
            >
              {t('전자공시에서 보기', 'View on DART')}
            </Button>
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default ExternalIpoEventDialog;
