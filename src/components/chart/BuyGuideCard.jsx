import { Box, Paper, Typography } from '@mui/material';
import { buildBuyGuide } from '../../utils/buyGuide';
import { buildViewGuide, formatPrice, normalizeCurrency } from '../../utils/priceAction';
import { useLang } from '../../i18n/langContext';

/**
 * 한눈에 보는 매수 가이드 카드
 * - BOS·Entry Long·피보나치·손익비 같은 용어를 몰라도
 *   "지금 얼마에 사는 게 제일 효율적인지"를 한 화면에서 알 수 있게 요약한다.
 * - 모든 숫자는 analyzePriceAction / evaluateEntryLong 계산값을 그대로 쓴다 (buildBuyGuide).
 */

const TONES = {
  good: { bg: '#ecfdf5', border: '#a7f3d0', accent: '#047857', body: '#065f46' },
  wait: { bg: '#fffbeb', border: '#fde68a', accent: '#b45309', body: '#92400e' },
  warn: { bg: '#fff7ed', border: '#fed7aa', accent: '#c2410c', body: '#9a3412' },
  watch: { bg: '#f1f5f9', border: '#cbd5e1', accent: '#475569', body: '#334155' },
  stop: { bg: '#fef2f2', border: '#fecaca', accent: '#b91c1c', body: '#991b1b' },
};

const BOX_TONES = {
  zone: { bg: '#faf5ff', border: '#e9d5ff', accent: '#7e22ce' },
  stop: { bg: '#fef2f2', border: '#fecaca', accent: '#b91c1c' },
  target: { bg: '#ecfdf5', border: '#a7f3d0', accent: '#047857' },
  rrGood: { bg: '#ecfdf5', border: '#a7f3d0', accent: '#047857' },
  rrMid: { bg: '#fffbeb', border: '#fde68a', accent: '#b45309' },
  rrBad: { bg: '#fef2f2', border: '#fecaca', accent: '#b91c1c' },
};

const VOLUME_TONES = {
  good: { bg: '#ecfdf5', border: '#a7f3d0', accent: '#047857' },
  warn: { bg: '#fff7ed', border: '#fed7aa', accent: '#c2410c' },
  wait: { bg: '#f8fafc', border: '#e2e8f0', accent: '#475569' },
};

// FVG(페어 밸류 갭) 한 줄: gold = 눌림목 구간과 겹침(강조) · pink = 불리시 · slate = 베어리시/없음
const FVG_TONES = {
  gold: { bg: '#fefce8', border: '#fde047', accent: '#854d0e' },
  pink: { bg: '#fdf2f8', border: '#fbcfe8', accent: '#9d174d' },
  slate: { bg: '#f8fafc', border: '#e2e8f0', accent: '#475569' },
};

function GuideBox({ label, value, sub, tone, tag }) {
  return (
    <Box
      sx={{
        p: { xs: 1, sm: 1.25 },
        borderRadius: 2,
        bgcolor: tone.bg,
        border: `1px solid ${tone.border}`,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.3,
      }}
    >
      <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, color: tone.accent, lineHeight: 1.3, wordBreak: 'keep-all' }}>
        {label}
      </Typography>
      {tag ? (
        <Typography
          component="span"
          sx={{
            alignSelf: 'flex-start',
            px: 0.7,
            py: 0.05,
            borderRadius: 1,
            bgcolor: tone.border,
            color: tone.accent,
            fontSize: '0.65rem',
            fontWeight: 800,
            lineHeight: 1.35,
          }}
        >
          {tag}
        </Typography>
      ) : null}
      <Typography
        sx={{
          fontSize: { xs: '0.95rem', sm: '1.05rem', md: '1.12rem' },
          fontWeight: 800,
          color: '#0f172a',
          lineHeight: 1.3,
          wordBreak: 'keep-all',
          letterSpacing: '-0.01em',
        }}
      >
        {value}
      </Typography>
      {sub ? (
        <Typography sx={{ fontSize: '0.72rem', color: '#475569', lineHeight: 1.4, wordBreak: 'keep-all' }}>
          {sub}
        </Typography>
      ) : null}
    </Box>
  );
}

export default function BuyGuideCard({ stock, analysis, entryEval }) {
  const { lang, t } = useLang();
  const guide = buildBuyGuide(analysis, entryEval, lang);
  if (!guide) return null;
  const currency = normalizeCurrency(analysis?.currency);

  const tone = TONES[guide.tone] || TONES.watch;

  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 1.25, sm: 1.5, md: 1.75 },
        mb: 2,
        borderRadius: 3,
        border: '1px solid #e2e8f0',
        bgcolor: 'white',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1 }}>
        <Typography sx={{ fontWeight: 800, fontSize: { xs: '0.98rem', md: '1.08rem' }, lineHeight: 1.25 }}>
          {t('💡 한눈에 보는 매수 가이드', '💡 Buy Guide at a Glance')}
        </Typography>
        <Typography variant="caption" color="text.secondary" fontWeight={700}>
          {(lang === 'en' && stock?.englishName) ? stock.englishName : stock?.name}{stock?.code ? ` (${stock.code})` : ''} · {t('현재가', 'Price')} {formatPrice(guide.price, currency, lang)}
        </Typography>
      </Box>

      {/* 한 줄 결론 배너 */}
      <Box
        sx={{
          p: { xs: 1.1, sm: 1.4 },
          borderRadius: 2,
          bgcolor: tone.bg,
          border: `1.5px solid ${tone.border}`,
          mb: { xs: 1, sm: 1.25 },
        }}
      >
        <Typography
          sx={{
            fontWeight: 800,
            color: tone.accent,
            fontSize: { xs: '1rem', sm: '1.12rem', md: '1.22rem' },
            lineHeight: 1.3,
            wordBreak: 'keep-all',
          }}
        >
          {guide.headline}
        </Typography>
        <Typography
          sx={{
            color: tone.body,
            fontSize: { xs: '0.78rem', sm: '0.85rem' },
            fontWeight: 600,
            lineHeight: 1.45,
            mt: 0.4,
            wordBreak: 'keep-all',
          }}
        >
          {guide.explain}
        </Typography>
      </Box>

      {/* 한 줄 보는 법 */}
      <Box sx={{ px: 1, py: 0.6, borderRadius: 1.5, bgcolor: '#fffbeb', border: '1px solid #fde68a', mb: { xs: 1, sm: 1.25 } }}>
        <Typography sx={{ fontSize: { xs: '0.74rem', sm: '0.78rem' }, fontWeight: 800, color: '#92400e', lineHeight: 1.45, wordBreak: 'keep-all' }}>
          {buildViewGuide(analysis, lang)}
        </Typography>
      </Box>

      {/* 돌파 거래량 조건 한 줄 */}
      {guide.volume ? (
        <Box
          sx={{
            px: 1,
            py: 0.6,
            borderRadius: 1.5,
            bgcolor: (VOLUME_TONES[guide.volume.tone] || VOLUME_TONES.wait).bg,
            border: `1px solid ${(VOLUME_TONES[guide.volume.tone] || VOLUME_TONES.wait).border}`,
            mb: { xs: 1, sm: 1.25 },
          }}
        >
          <Typography
            sx={{
              fontSize: { xs: '0.74rem', sm: '0.78rem' },
              fontWeight: 800,
              color: (VOLUME_TONES[guide.volume.tone] || VOLUME_TONES.wait).accent,
              lineHeight: 1.45,
              wordBreak: 'keep-all',
            }}
          >
            {guide.volume.text}
          </Typography>
        </Box>
      ) : null}

      {/* FVG(페어 밸류 갭) 한 줄 — 눌림목 구간과 겹치면 금색으로 강조 */}
      {guide.fvg ? (
        <Box
          sx={{
            px: 1,
            py: 0.6,
            borderRadius: 1.5,
            bgcolor: (FVG_TONES[guide.fvg.tone] || FVG_TONES.slate).bg,
            border: `1px solid ${(FVG_TONES[guide.fvg.tone] || FVG_TONES.slate).border}`,
            mb: { xs: 1, sm: 1.25 },
          }}
        >
          <Typography
            sx={{
              fontSize: { xs: '0.74rem', sm: '0.78rem' },
              fontWeight: 800,
              color: (FVG_TONES[guide.fvg.tone] || FVG_TONES.slate).accent,
              lineHeight: 1.45,
              wordBreak: 'keep-all',
            }}
          >
            {guide.fvg.text}
          </Typography>
        </Box>
      ) : null}

      {/* 4가지 핵심 숫자 */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' },
          gap: { xs: 0.75, sm: 1 },
        }}
      >
        <GuideBox
          label={t('가장 효율적인 매수 구간', 'Most Efficient Buy Zone')}
          tone={BOX_TONES.zone}
          tag={guide.zone.tag}
          value={guide.zone.value}
          sub={guide.zone.sub}
        />
        <GuideBox
          label={t('손절 기준 (이 아래면 정리)', 'Stop Loss (exit below this)')}
          tone={BOX_TONES.stop}
          value={guide.stop.value}
          sub={guide.stop.sub}
        />
        <GuideBox
          label={t('목표 가격 (1차·2차 익절)', 'Targets (TP1 · TP2)')}
          tone={BOX_TONES.target}
          value={guide.target.value}
          sub={guide.target.sub}
        />
        <GuideBox
          label={t('기대 손익비', 'Risk / Reward')}
          tone={BOX_TONES[guide.rr.tone] || BOX_TONES.rrMid}
          value={guide.rr.value}
          sub={guide.rr.sub}
        />
      </Box>

      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1, fontSize: '0.7rem', lineHeight: 1.45 }}>
        {t(
          '※ 참고용 기술적 분석이며 투자 권유·매매 신호가 아닙니다. 손익비는 매수 구간 중간값에서 1주로 샀을 때 기준(수수료·세금 제외)이에요.',
          '※ Technical analysis for reference only — not investment advice or a trading signal. R:R is based on buying 1 share at the buy zone midpoint (excluding fees and taxes).',
        )}
      </Typography>
    </Paper>
  );
}
