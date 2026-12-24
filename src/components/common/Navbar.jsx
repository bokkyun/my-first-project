import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AppBar, Toolbar, IconButton, Box, Menu, MenuItem,
  Avatar, Tooltip, Divider, ListItemIcon, Badge, useMediaQuery, useTheme,
  Button, CircularProgress,
} from '@mui/material';
import MoneyCalAiTitle from './MoneyCalAiTitle';
import {
  CalendarMonth, GroupAdd, PersonAdd,
  Logout, Settings, Notifications, Menu as MenuIcon, Receipt,
} from '@mui/icons-material';
import { useAuth } from '../../hooks/useAuth';
import { getAuthDisplayName, getDisplayEmail, getAvatarLetter } from '../../utils/profileDisplay';
import { useLang } from '../../i18n/langContext';
import { withLang } from '../../i18n/lang';
import LangToggle from './LangToggle';

/**
 * 전체 상단 네비게이션 바
 *
 * Props:
 * @param {object} profile - 현재 유저 프로필 [Optional]
 * @param {function} onMenuClick - 모바일 사이드바 토글 핸들러 [Optional]
 *
 * Example usage:
 * <Navbar profile={profile} onMenuClick={fn} />
 */
function Navbar({ profile, onMenuClick, showLangToggle = false }) {
  const navigate = useNavigate();
  const { user, signOut, loading, signInWithGoogle } = useAuth();
  const { lang, t } = useLang();
  /** 데스크톱 헤더 언어 토글 (모바일은 캘린더 상단 버튼 줄의 토글을 쓴다) */
  const desktopLangToggle = showLangToggle ? (
    <Box sx={{ display: { xs: 'none', md: 'inline-flex' }, flexShrink: 0 }}>
      <LangToggle />
    </Box>
  ) : null;
  const [anchorEl, setAnchorEl] = useState(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const handleMenuOpen = (e) => setAnchorEl(e.currentTarget);
  const handleMenuClose = () => setAnchorEl(null);

  const goHome = () => navigate(withLang('/', lang));

  const handleSignOut = async () => {
    handleMenuClose();
    await signOut();
    navigate(withLang('/', lang));
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    const { error } = await signInWithGoogle();
    setGoogleLoading(false);
    if (error) navigate('/login');
  };

  const displayName = profile?.nickname || getAuthDisplayName(user);
  const displayEmail = getDisplayEmail(profile, user);
  const avatarLetter = getAvatarLetter(profile, user);

  if (loading) {
    return (
      <AppBar position="sticky" elevation={1} sx={{ bgcolor: 'white', color: 'text.primary' }}>
        <Toolbar sx={{ gap: 1 }}>
          {isMobile && onMenuClick && (
            <IconButton onClick={onMenuClick} edge="start" sx={{ mr: 0.5 }} disabled>
              <MenuIcon />
            </IconButton>
          )}
          <CalendarMonth sx={{ color: 'primary.main', mr: 0.5 }} />
          <MoneyCalAiTitle variant="h6" sx={{ flexShrink: 0 }} />
          <Box sx={{ flex: 1 }} />
          <CircularProgress size={22} sx={{ color: 'primary.main' }} />
        </Toolbar>
      </AppBar>
    );
  }

  if (!user) {
    return (
      <AppBar position="sticky" elevation={1} sx={{ bgcolor: 'white', color: 'text.primary' }}>
        <Toolbar sx={{ gap: 1, flexWrap: 'wrap' }}>
          {isMobile && onMenuClick && (
            <IconButton onClick={onMenuClick} edge="start" sx={{ mr: 0.5 }}>
              <MenuIcon />
            </IconButton>
          )}
          <CalendarMonth sx={{ color: 'primary.main', mr: 0.5 }} />
          <Box onClick={goHome} sx={{ cursor: 'pointer', flexShrink: 0 }}>
            <MoneyCalAiTitle variant="h6" />
          </Box>

          <Box sx={{ flex: 1 }} />

          {desktopLangToggle}

          <Button component={Link} to={withLang('/intro', lang)} color="inherit" size="small" sx={{ fontWeight: 600, textTransform: 'none' }}>
            {t('소개', 'About')}
          </Button>
          <Button component={Link} to={withLang('/login', lang)} variant="outlined" size="small" sx={{ borderRadius: 2 }}>
            {t('로그인', 'Log in')}
          </Button>
          <Button
            variant="outlined"
            size="small"
            onClick={handleGoogleLogin}
            disabled={googleLoading}
            sx={{
              borderRadius: 2,
              borderColor: '#dadce0',
              color: 'text.primary',
              textTransform: 'none',
              '&:hover': { borderColor: '#bbb', bgcolor: '#f8f8f8' },
            }}
            startIcon={
              googleLoading ? <CircularProgress size={16} /> : (
                <Box
                  component="img"
                  src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
                  alt=""
                  sx={{ width: 16, height: 16 }}
                />
              )
            }
          >
            {t('google로 로그인하기', 'Sign in with Google')}
          </Button>
          <Button component={Link} to={withLang('/signup', lang)} variant="contained" size="small" sx={{ borderRadius: 2 }}>
            {t('회원가입', 'Sign up')}
          </Button>
        </Toolbar>
      </AppBar>
    );
  }

  return (
    <AppBar position="sticky" elevation={1} sx={{ bgcolor: 'white', color: 'text.primary' }}>
      <Toolbar sx={{ gap: 1 }}>
        {isMobile && onMenuClick && (
          <IconButton onClick={onMenuClick} edge="start" sx={{ mr: 0.5 }}>
            <MenuIcon />
          </IconButton>
        )}

        <CalendarMonth sx={{ color: 'primary.main', mr: 0.5 }} />
        <Box onClick={goHome} sx={{ cursor: 'pointer', flexShrink: 0 }}>
          <MoneyCalAiTitle variant="h6" />
        </Box>

        <Box sx={{ flex: 1 }} />

        {desktopLangToggle}

        <Tooltip title={t('알림', 'Notifications')}>
          <IconButton>
            <Badge badgeContent={0} color="error">
              <Notifications />
            </Badge>
          </IconButton>
        </Tooltip>

        <Tooltip title={t('로그아웃', 'Log out')}>
          <IconButton onClick={handleSignOut} sx={{ color: 'error.main' }}>
            <Logout />
          </IconButton>
        </Tooltip>

        <Tooltip title={t('프로필', 'Profile')}>
          <IconButton onClick={handleMenuOpen}>
            <Avatar sx={{ width: 32, height: 32, bgcolor: 'primary.main', fontSize: '0.9rem' }}>
              {avatarLetter}
            </Avatar>
          </IconButton>
        </Tooltip>

        <Menu
          anchorEl={anchorEl}
          open={Boolean(anchorEl)}
          onClose={handleMenuClose}
          transformOrigin={{ horizontal: 'right', vertical: 'top' }}
          anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
          PaperProps={{ sx: { minWidth: 180, borderRadius: 2, mt: 1 } }}
        >
          <Box sx={{ px: 2, py: 1 }}>
            <Box component="span" sx={{ display: 'block', fontWeight: 600, fontSize: '0.875rem' }}>
              {displayName || t('프로필', 'Profile')}
            </Box>
            <Box component="span" sx={{ display: 'block', fontSize: '0.75rem', color: 'text.secondary' }}>
              {displayEmail}
            </Box>
          </Box>
          <Divider />
          <MenuItem onClick={() => { handleMenuClose(); navigate('/groups/create'); }}>
            <ListItemIcon><GroupAdd fontSize="small" /></ListItemIcon>
            {t('그룹 생성', 'Create Group')}
          </MenuItem>
          <MenuItem onClick={() => { handleMenuClose(); navigate('/groups/join'); }}>
            <ListItemIcon><PersonAdd fontSize="small" /></ListItemIcon>
            {t('그룹 가입', 'Join Group')}
          </MenuItem>
          <Divider />
          <MenuItem onClick={() => { handleMenuClose(); navigate('/expenses'); }}>
            <ListItemIcon><Receipt fontSize="small" /></ListItemIcon>
            {t('영수증 등록', 'Add Receipt')}
          </MenuItem>
          <Divider />
          <MenuItem onClick={() => { handleMenuClose(); navigate('/profile'); }}>
            <ListItemIcon><Settings fontSize="small" /></ListItemIcon>
            {t('프로필 설정', 'Profile Settings')}
          </MenuItem>
          <MenuItem onClick={handleSignOut} sx={{ color: 'error.main' }}>
            <ListItemIcon><Logout fontSize="small" color="error" /></ListItemIcon>
            {t('로그아웃', 'Log out')}
          </MenuItem>
        </Menu>
      </Toolbar>
    </AppBar>
  );
}

export default Navbar;
