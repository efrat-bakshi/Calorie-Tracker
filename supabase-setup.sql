-- ============================================================================
-- הגדרת טבלאות ופרטיות מוחלטת (Row Level Security) עבור יומן תזונה רב-משתתפים
-- בטוח להרצה חוזרת (Idempotent) בתוך Supabase -> SQL Editor -> New Query -> Run
-- ============================================================================

-- 1. טבלת ארוחות יומיות לכל משתמש
create table if not exists public.meals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  date text not null,
  meal_type text not null,
  name text not null,
  calories numeric not null default 0,
  protein numeric not null default 0,
  carbs numeric not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_meals_user_date on public.meals(user_id, date);

-- 2. טבלת יעדים אישיים לכל משתמש (כולל יעד שתיית מים יומי)
create table if not exists public.user_goals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  calories numeric not null default 1800,
  protein numeric not null default 120,
  carbs numeric not null default 180,
  water_goal numeric not null default 2000,
  updated_at timestamptz not null default now()
);

alter table public.user_goals add column if not exists water_goal numeric not null default 2000;

-- 3. טבלת מועדפים / מאכלים קבועים לכל משתמש
create table if not exists public.favorite_foods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  calories numeric not null default 0,
  protein numeric not null default 0,
  carbs numeric not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_favorites_user on public.favorite_foods(user_id);

-- 4. טבלת מעקב שתיית מים יומי לכל משתמש
create table if not exists public.daily_water (
  user_id uuid not null references auth.users(id) on delete cascade,
  date text not null,
  amount_ml numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, date)
);

-- 5. הפעלת הגנת פרטיות ברמת השורה (Row Level Security)
alter table public.meals enable row level security;
alter table public.user_goals enable row level security;
alter table public.favorite_foods enable row level security;
alter table public.daily_water enable row level security;

-- 6. חוקי אבטחה: כל משתמש ניגש אך ורק לנתונים שלו
drop policy if exists "Users can view own meals" on public.meals;
create policy "Users can view own meals" on public.meals for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own meals" on public.meals;
create policy "Users can insert own meals" on public.meals for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own meals" on public.meals;
create policy "Users can update own meals" on public.meals for update using (auth.uid() = user_id);

drop policy if exists "Users can delete own meals" on public.meals;
create policy "Users can delete own meals" on public.meals for delete using (auth.uid() = user_id);

drop policy if exists "Users can view own goals" on public.user_goals;
create policy "Users can view own goals" on public.user_goals for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own goals" on public.user_goals;
create policy "Users can insert own goals" on public.user_goals for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own goals" on public.user_goals;
create policy "Users can update own goals" on public.user_goals for update using (auth.uid() = user_id);

drop policy if exists "Users can view own favorites" on public.favorite_foods;
create policy "Users can view own favorites" on public.favorite_foods for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own favorites" on public.favorite_foods;
create policy "Users can insert own favorites" on public.favorite_foods for insert with check (auth.uid() = user_id);

drop policy if exists "Users can delete own favorites" on public.favorite_foods;
create policy "Users can delete own favorites" on public.favorite_foods for delete using (auth.uid() = user_id);

drop policy if exists "Users can view own water" on public.daily_water;
create policy "Users can view own water" on public.daily_water for select using (auth.uid() = user_id);

drop policy if exists "Users can insert own water" on public.daily_water;
create policy "Users can insert own water" on public.daily_water for insert with check (auth.uid() = user_id);

drop policy if exists "Users can update own water" on public.daily_water;
create policy "Users can update own water" on public.daily_water for update using (auth.uid() = user_id);
