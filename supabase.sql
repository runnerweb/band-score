-- 합주 악보: Supabase 설정 스크립트
-- Supabase 대시보드 > SQL Editor > New query 에 전체를 붙여 넣고 Run 을 누르세요.
-- 한 번만 실행하면 됩니다. 다시 실행해도 문제가 생기지 않게 작성했습니다.

-- 1) 곡 정보
create table if not exists public.songs (
  id          text primary key,
  band        text not null,
  title       text not null,
  artist      text default '',
  key         text default '',
  bpm         int,
  memo        text default '',
  pages       int,
  marks       jsonb not null default '[]'::jsonb,
  updated_at  timestamptz not null default now()
);
-- 예전 버전에서 업데이트하는 경우를 위한 구간(마커) 칸
alter table public.songs add column if not exists marks jsonb not null default '[]'::jsonb;
create index if not exists songs_band_idx on public.songs (band);

-- 2) 셋리스트
create table if not exists public.setlists (
  id          text primary key,
  band        text not null,
  name        text not null,
  song_ids    jsonb not null default '[]'::jsonb,
  updated_at  timestamptz not null default now()
);
create index if not exists setlists_band_idx on public.setlists (band);

-- 3) 밴드 공용 필기 (페이지마다 한 줄)
create table if not exists public.annotations (
  band        text not null,
  song_id     text not null,
  page        int  not null,
  strokes     jsonb not null default '[]'::jsonb,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  primary key (band, song_id, page)
);

-- 3-1) 연습 음원 정보 (파일은 저장소의 scores/밴드코드/audio/ 아래)
alter table public.songs add column if not exists audio jsonb;

-- 3-1-1) 가사
alter table public.songs add column if not exists lyrics text;
-- 3-3) 곡 폴더 · 악기 파트 (한 곡에 파트별 악보가 여러 개일 때 같은 폴더 이름으로 묶음)
alter table public.songs add column if not exists folder text default '';
alter table public.songs add column if not exists part text default '';
alter table public.songs add column if not exists ord double precision;
-- 3-4) 빈 폴더(곡): 악보를 넣기 전에 폴더만 먼저 만들어 둘 때
create table if not exists public.folders (
  id          text primary key,
  band        text not null,
  name        text not null,
  updated_at  timestamptz not null default now()
);
create index if not exists folders_band_idx on public.folders (band);
-- 3-5) 셋리스트 폴더 (예: '12월 공연'), 빈 셋리스트 폴더
alter table public.setlists add column if not exists folder text default '';
create table if not exists public.set_folders (
  id          text primary key,
  band        text not null,
  name        text not null,
  updated_at  timestamptz not null default now()
);
create index if not exists set_folders_band_idx on public.set_folders (band);

-- 3-2) 합주 일정
create table if not exists public.events (
  id          text primary key,
  band        text not null,
  title       text not null default '합주',
  starts      text not null,          -- 'YYYY-MM-DDTHH:mm' (한국 시간 그대로)
  ends        text default '',        -- 'HH:mm'
  place       text default '',
  set_id      text,
  memo        text default '',
  updated_at  timestamptz not null default now()
);
create index if not exists events_band_idx on public.events (band);
alter table public.events add column if not exists kind text default '합주';
alter table public.events add column if not exists series text;

-- 3-3) 참석 여부 (멤버마다 한 줄)
create table if not exists public.rsvps (
  band        text not null,
  event_id    text not null,
  name        text not null,
  status      text not null,          -- yes / maybe / no
  updated_at  timestamptz not null default now(),
  primary key (band, event_id, name)
);

-- 4) 접근 권한
--    이 프로젝트를 우리 밴드만 쓴다는 전제로, anon key 를 가진 사람은 읽고 쓸 수 있게 합니다.
--    anon key 와 프로젝트 URL 은 멤버끼리만 공유하세요.
alter table public.songs       enable row level security;
alter table public.setlists    enable row level security;
alter table public.annotations enable row level security;
alter table public.events      enable row level security;
alter table public.rsvps       enable row level security;
alter table public.folders     enable row level security;
alter table public.set_folders enable row level security;

drop policy if exists "band members" on public.songs;
drop policy if exists "band members" on public.setlists;
drop policy if exists "band members" on public.annotations;
drop policy if exists "band members" on public.events;
drop policy if exists "band members" on public.rsvps;
drop policy if exists "band members" on public.folders;
drop policy if exists "band members" on public.set_folders;
create policy "band members" on public.songs       for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.setlists    for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.annotations for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.events      for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.rsvps       for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.folders     for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.set_folders for all to anon, authenticated using (true) with check (true);

-- 4-1) 테이블 사용 권한
--    최근 Supabase 프로젝트는 SQL로 만든 테이블에 앱(Publishable key)의 접근 권한을 자동으로 주지 않습니다.
--    이 줄이 없으면 앱에서 "permission denied for table songs" 오류가 납니다.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.songs, public.setlists, public.annotations, public.events, public.rsvps, public.folders, public.set_folders to anon, authenticated;

-- 5) 악보 PDF 저장소 (비공개 버킷)
insert into storage.buckets (id, name, public)
values ('scores', 'scores', false)
on conflict (id) do nothing;

drop policy if exists "band scores read"   on storage.objects;
drop policy if exists "band scores write"  on storage.objects;
drop policy if exists "band scores update" on storage.objects;
drop policy if exists "band scores delete" on storage.objects;
create policy "band scores read"   on storage.objects for select to anon, authenticated using (bucket_id = 'scores');
create policy "band scores write"  on storage.objects for insert to anon, authenticated with check (bucket_id = 'scores');
create policy "band scores update" on storage.objects for update to anon, authenticated using (bucket_id = 'scores') with check (bucket_id = 'scores');
create policy "band scores delete" on storage.objects for delete to anon, authenticated using (bucket_id = 'scores');
