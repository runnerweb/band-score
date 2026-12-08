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

-- 4) 접근 권한
--    이 프로젝트를 우리 밴드만 쓴다는 전제로, anon key 를 가진 사람은 읽고 쓸 수 있게 합니다.
--    anon key 와 프로젝트 URL 은 멤버끼리만 공유하세요.
alter table public.songs       enable row level security;
alter table public.setlists    enable row level security;
alter table public.annotations enable row level security;

drop policy if exists "band members" on public.songs;
drop policy if exists "band members" on public.setlists;
drop policy if exists "band members" on public.annotations;
create policy "band members" on public.songs       for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.setlists    for all to anon, authenticated using (true) with check (true);
create policy "band members" on public.annotations for all to anon, authenticated using (true) with check (true);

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
