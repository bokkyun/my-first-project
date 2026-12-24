import { ToggleButton, ToggleButtonGroup } from '@mui/material';
import { useLang } from '../../i18n/langContext';

/**
 * KO | EN 언어 전환 토글
 * - 누르면 localStorage(moneycal_lang)와 URL(?lang=ko|en)에 저장된다.
 * - 캘린더·차트분석기 상단 헤더에서 사용.
 */
export default function LangToggle({ sx, size = 'small' }) {
  const { lang, setLang } = useLang();
  return (
    <ToggleButtonGroup
      exclusive
      size={size}
      value={lang}
      onChange={(_, value) => {
        if (value) setLang(value);
      }}
      aria-label="Language / 언어"
      sx={{
        flexShrink: 0,
        '& .MuiToggleButton-root': {
          px: { xs: 0.8, sm: 1 },
          py: 0.25,
          minWidth: 0,
          lineHeight: 1.25,
          fontWeight: 800,
          fontSize: { xs: '0.7rem', sm: '0.75rem' },
          textTransform: 'none',
          color: '#475569',
          borderColor: '#cbd5e1',
          '&:hover': { bgcolor: '#f1f5f9' },
        },
        '& .MuiToggleButton-root.Mui-selected': {
          bgcolor: 'primary.main',
          color: '#fff',
          borderColor: 'primary.main',
          '&:hover': { bgcolor: 'primary.dark' },
        },
        ...sx,
      }}
    >
      <ToggleButton value="ko" aria-label="한국어">KO</ToggleButton>
      <ToggleButton value="en" aria-label="English">EN</ToggleButton>
    </ToggleButtonGroup>
  );
}
