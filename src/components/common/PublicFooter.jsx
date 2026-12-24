import { Box, Container, Typography, Link as MuiLink, Divider } from '@mui/material';
import { Link } from 'react-router-dom';
import { CalendarMonth } from '@mui/icons-material';
import { useLang } from '../../i18n/langContext';
import { withLang } from '../../i18n/lang';

/**
 * 공개 페이지 공통 푸터
 */
function PublicFooter() {
  const { lang, t } = useLang();
  return (
    <Box
      component="footer"
      sx={{ bgcolor: '#1a1a2e', color: 'grey.400', mt: 'auto', pt: 5, pb: 4 }}
    >
      <Container maxWidth="lg">
        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            justifyContent: 'space-between',
            gap: 4,
            mb: 4,
          }}
        >
          {/* 브랜드 */}
          <Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              <CalendarMonth sx={{ color: 'primary.main', fontSize: 28 }} />
              <Typography variant="h6" fontWeight={700} color="white">
                MoneyCal
              </Typography>
            </Box>
            <Typography variant="body2" sx={{ maxWidth: 440, lineHeight: 1.8 }}>
              {t(
                '공모주와 아파트청약 스케줄이 내 달력에 자동등록+알람 기능. 내가 등록한 공유 스케줄은 팀원, 가족, 친구 등 선택적으로 공유하여 공유받은 팀원 달력에도 내가 등록한 스케줄 표시해주는 만능 금융스케줄+내스케줄+팀스케줄 관리툴입니다.',
                'Automatically adds IPO and housing subscription schedules to your calendar with alerts. Share the schedules you create with teammates, family, or friends so they also appear on their calendars — an all-in-one tool for finance, personal, and team schedules.',
              )}
            </Typography>
          </Box>

          {/* 링크 */}
          <Box sx={{ display: 'flex', gap: { xs: 4, md: 8 } }}>
            <Box>
              <Typography variant="subtitle2" color="white" fontWeight={700} sx={{ mb: 1.5 }}>
                {t('서비스', 'Services')}
              </Typography>
              {[
                { label: t('캘린더(참고 일정)', 'Calendar (reference)'), to: '/' },
                { label: t('프라이스 액션 차트 분석', 'Price Action Chart Analysis'), to: '/chart-tool' },
                { label: t('MoneyCal 소개', 'About MoneyCal'), to: '/intro' },
                { label: t('서비스 소개', 'About'), to: '/about' },
                { label: t('로그인', 'Log in'), to: '/login' },
                { label: t('회원가입', 'Sign up'), to: '/signup' },
              ].map((item) => (
                <Box key={item.to} sx={{ mb: 0.8 }}>
                  <MuiLink
                    component={Link}
                    to={withLang(item.to, lang)}
                    underline="hover"
                    sx={{ color: 'grey.400', fontSize: '0.875rem' }}
                  >
                    {item.label}
                  </MuiLink>
                </Box>
              ))}
            </Box>

            <Box>
              <Typography variant="subtitle2" color="white" fontWeight={700} sx={{ mb: 1.5 }}>
                {t('정책', 'Policies')}
              </Typography>
              {[
                { label: t('개인정보처리방침', 'Privacy Policy'), to: '/privacy' },
                { label: t('이용약관', 'Terms of Service'), to: '/terms' },
              ].map((item) => (
                <Box key={item.to} sx={{ mb: 0.8 }}>
                  <MuiLink
                    component={Link}
                    to={withLang(item.to, lang)}
                    underline="hover"
                    sx={{ color: 'grey.400', fontSize: '0.875rem' }}
                  >
                    {item.label}
                  </MuiLink>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>

        <Divider sx={{ borderColor: 'grey.800', mb: 3 }} />

        <Box
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', sm: 'row' },
            justifyContent: 'space-between',
            alignItems: { xs: 'flex-start', sm: 'center' },
            gap: 1,
          }}
        >
          <Typography variant="caption">
            © {new Date().getFullYear()} MoneyCal. All rights reserved.
          </Typography>
          <Box sx={{ display: 'flex', gap: 2 }}>
            <MuiLink
              component={Link}
              to={withLang('/privacy', lang)}
              underline="hover"
              sx={{ color: 'grey.500', fontSize: '0.75rem' }}
            >
              {t('개인정보처리방침', 'Privacy Policy')}
            </MuiLink>
            <MuiLink
              component={Link}
              to={withLang('/terms', lang)}
              underline="hover"
              sx={{ color: 'grey.500', fontSize: '0.75rem' }}
            >
              {t('이용약관', 'Terms of Service')}
            </MuiLink>
          </Box>
        </Box>
      </Container>
    </Box>
  );
}

export default PublicFooter;
