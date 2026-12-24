import { Box, Paper, Typography } from '@mui/material';
import { useLang } from '../../i18n/langContext';

/**
 * 과거 승률 백테스트 대시보드 카드
 * - runWinRateBacktest() 가 실제 일봉 캔들에서 계산한 표본 수·도달 건수만 그대로 보여준다.
 * - 표본이 0건이면 수치 대신 "동일 조건 신호 없음" 안내만 표시한다 (가짜 수치 없음).
 */

const ROWS = [
  { key: 'tp1', label: '1차 익절', color: '#059669' },
  { key: 'tp2', label: '2차 익절', color: '#ea580c' },
  { key: 'tp3', label: '3차 익절', color: '#7e22ce' },
  { key: 'sl', label: '손절', color: '#dc2626' },
];

function pctOf(count, total) {
  if (!(total > 0)) return 0;
  return Math.round((count / total) * 100);
}

function shortDate(date) {
  return date ? date.slice(5).replace('-', '.') : '';
}

export default function WinRateCard({ backtest, dense = false }) {
  const { lang, t } = useLang();
  if (!backtest) return null;
  const { total, bars, from, to, winRate } = backtest;
  const zero = total === 0;
  const rows = lang === 'en'
    ? [
      { key: 'tp1', label: 'TP1', color: '#059669' },
      { key: 'tp2', label: 'TP2', color: '#ea580c' },
      { key: 'tp3', label: 'TP3', color: '#7e22ce' },
      { key: 'sl', label: 'Stop Loss', color: '#dc2626' },
    ]
    : ROWS;

  return (
    <Paper
      elevation={0}
      sx={{
        p: { xs: 1.5, md: dense ? 1.5 : 1.75 },
        borderRadius: 3,
        border: '1px solid #e2e8f0',
        bgcolor: 'white',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1 }}>
        <Typography sx={{ fontWeight: 800, fontSize: { xs: '0.98rem', md: '1.02rem' }, lineHeight: 1.25 }}>
          {t('🎯 과거 승률 백테스트', '🎯 Historical Win Rate Backtest')}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
          {t(`최근 일봉 ${bars}봉 기준`, `Last ${bars} daily bars`)}{from && to ? ` · ${shortDate(from)}~${shortDate(to)}` : ''}
        </Typography>
      </Box>

      {zero ? (
        <Box
          sx={{
            p: 1.4,
            borderRadius: 2,
            bgcolor: '#f8fafc',
            border: '1px dashed #cbd5e1',
          }}
        >
          <Typography sx={{ fontWeight: 800, fontSize: '0.86rem', color: '#475569', lineHeight: 1.45, wordBreak: 'keep-all' }}>
            {t('최근 기간 내 동일 조건 신호 없음 (200봉으로 늘려 확인)', 'No matching signals in the recent period (try 200 bars)')}
          </Typography>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5, lineHeight: 1.45, wordBreak: 'keep-all' }}>
            {t(
              '이 종목 일봉에서 매입 돌파 기준선을 돌파한 뒤 매수 추천 구간으로 들어온 과거 신호가 아직 없어요.',
              'No past signal yet where this stock broke above the breakout line and entered the pullback buy zone.',
            )}
          </Typography>
        </Box>
      ) : (
        <>
          {/* 1차 익절 승률 헤드라인 */}
          <Box
            sx={{
              p: 1.25,
              borderRadius: 2,
              bgcolor: '#ecfdf5',
              border: '1px solid #a7f3d0',
              mb: 1.25,
            }}
          >
            <Typography variant="caption" sx={{ fontWeight: 800, color: '#047857', display: 'block', letterSpacing: '0.01em' }}>
              {t('1차 익절 승률', 'TP1 Win Rate')}
            </Typography>
            <Typography
              component="div"
              sx={{
                fontWeight: 800,
                fontSize: { xs: '1.35rem', md: '1.5rem' },
                color: '#047857',
                lineHeight: 1.2,
                display: 'flex',
                alignItems: 'baseline',
                gap: 0.75,
                flexWrap: 'wrap',
              }}
            >
              <span>{winRate}%</span>
              <Box component="span" sx={{ fontSize: '0.86rem', color: '#065f46', fontWeight: 700 }}>
                · {t(`총 ${total}건`, `${total} signal${total === 1 ? '' : 's'}`)}
              </Box>
            </Typography>
          </Box>

          {/* 1차·2차·3차 익절 / 손절 도달 건수·비율 프로그레스 바 */}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.9 }}>
            {rows.map((row) => {
              const count = backtest[row.key] || 0;
              const pct = pctOf(count, total);
              return (
                <Box key={row.key}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: 0.35 }}>
                    <Typography sx={{ fontWeight: 800, fontSize: '0.78rem', color: row.color, letterSpacing: '0.02em' }}>
                      {row.label}
                    </Typography>
                    <Typography sx={{ fontWeight: 700, fontSize: '0.78rem', color: '#334155' }}>
                      {t(`${count}건`, `${count}`)} · {pct}%
                    </Typography>
                  </Box>
                  <Box
                    sx={{
                      height: 8,
                      borderRadius: 4,
                      bgcolor: '#e2e8f0',
                      overflow: 'hidden',
                    }}
                  >
                    <Box
                      sx={{
                        width: `${pct}%`,
                        height: '100%',
                        borderRadius: 4,
                        bgcolor: row.color,
                        transition: 'width 0.3s ease',
                      }}
                    />
                  </Box>
                </Box>
              );
            })}
          </Box>
        </>
      )}

      <Typography
        variant="caption"
        color="text.secondary"
        display="block"
        sx={{ mt: 1.1, fontSize: '0.7rem', lineHeight: 1.5, wordBreak: 'keep-all' }}
      >
        {t('※ 과거 일봉 기준 단순 백테스트 결과이며 미래 수익을 보장하지 않습니다', '※ Simple backtest on past daily candles; does not guarantee future returns.')}
      </Typography>
      <Typography
        variant="caption"
        color="text.secondary"
        display="block"
        sx={{ mt: 0.35, fontSize: '0.67rem', lineHeight: 1.5, wordBreak: 'keep-all' }}
      >
        {t(
          '신호: 매입 돌파 기준선 돌파 후 매수 추천 구간 종가 진입 · 매수가는 구간 중간값 · 손절가는 구간 저점−평균 변동폭×0.5 · 목표는 피보나치 1.272 / 1.414 / 1.618 확장 · 한 봉에서 손절·목표가가 겹치면 손절 먼저 도달로 계산 · 손절 도달은 목표 도달 이후의 경우도 포함',
          'Signal: close enters the pullback buy zone after breaking the breakout line · Entry = zone midpoint · Stop = zone low − avg range × 0.5 · Targets = Fibonacci 1.272 / 1.414 / 1.618 extensions · If stop and target occur in the same bar, stop counts as hit first · Stop hits after a target hit are also counted',
        )}
      </Typography>
    </Paper>
  );
}
