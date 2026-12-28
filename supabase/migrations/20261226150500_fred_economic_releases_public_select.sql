-- 머니캘 미국 거시지표(FRED) 비회원 공개 조회
--
-- 배경:
--   20260201120000_fred_economic_releases.sql 에서는
--   fred_economic_releases_select_authenticated (to authenticated) 정책만 있어
--   비회원(anon) 캘린더에서 GDP·CPI·PCE·PPI·NFP·M2·실업률 일정이 보이지 않았다.
--
-- 적용:
--   Supabase 대시보드 → SQL Editor → New query 에 붙여넣고 Run
--   (또는 supabase link 후 supabase db push)
--
-- 참고:
--   - 읽기(SELECT)만 공개한다. INSERT/UPDATE/DELETE 정책은 추가하지 않으므로
--     쓰기는 기존처럼 service_role(Edge Function sync-fred-releases, GitHub Actions)만 가능하다.
--   - 프론트엔드(src/hooks/useFredEconomicEvents.js)의 로그인(userId) 게이트 제거와
--     함께 배포해야 비회원 캘린더에 실제로 표시된다.

alter table public.fred_economic_releases enable row level security;

-- Supabase 기본 권한으로 anon 에도 SELECT 가 있지만, 기본 권한이 바뀐 환경에서도
-- 확실히 동작하도록 명시한다(RLS 정책이 행 범위를 계속 제한).
grant select on table public.fred_economic_releases to anon;

drop policy if exists "fred_economic_releases_select_anon" on public.fred_economic_releases;

create policy "fred_economic_releases_select_anon"
  on public.fred_economic_releases
  for select
  to anon
  using (true);
