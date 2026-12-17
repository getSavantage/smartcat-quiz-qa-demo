-- Apply in the already verified dedicated QA Supabase project only after approval.
-- Used via authenticated app token. No service-role key, writes on every authorized check.
begin;
create table quiz_qa_private.live_check_budget (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  bucket date not null,
  calls integer not null check (calls between 1 and 12),
  last_at timestamptz not null
);
alter table quiz_qa_private.live_check_budget enable row level security;
revoke all on quiz_qa_private.live_check_budget from public, anon, authenticated;
create function public.claim_quiz_qa_live_check() returns boolean
language plpgsql security definer set search_path = pg_catalog as $$
declare
  person uuid := auth.uid();
  now_at timestamptz := statement_timestamp();
  today date := (now_at at time zone 'UTC')::date;
  taken integer;
begin
  if person is null or (auth.jwt()->>'is_anonymous') is distinct from 'false' then return false; end if;
  insert into quiz_qa_private.live_check_budget(owner_id,bucket,calls,last_at)
    values (person,today,1,now_at)
  on conflict (owner_id) do update
    set bucket=today, calls=case when live_check_budget.bucket=today then live_check_budget.calls+1 else 1 end,
        last_at=now_at
  where live_check_budget.last_at<=now_at - interval '4 seconds'
    and (live_check_budget.bucket<>today or live_check_budget.calls<12)
  returning calls into taken;
  return taken is not null;
end $$;
revoke all on function public.claim_quiz_qa_live_check() from public, anon, authenticated;
grant execute on function public.claim_quiz_qa_live_check() to authenticated;
commit;
