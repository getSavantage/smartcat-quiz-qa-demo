-- PROPOSED only; apply to the existing dedicated QA project after explicit approval.
-- Zero active spend, no API credentials, no stored quiz content. Requires guest capacity migration 005.
begin;
create table quiz_qa_private.deepseek_budget (
  id smallint primary key check(id=1),
  enabled boolean not null default false,
  cap_micro_usd integer check(cap_micro_usd between 315893 and 650000),
  committed_micro_usd integer not null default 0 check(committed_micro_usd between 0 and 650000),
  price_revision text check(price_revision is null or price_revision='deepseek-flash-1214-peak-030-120'),
  price_checked_at timestamptz,
  price_expires_at timestamptz,
  check(cap_micro_usd is null or committed_micro_usd<=cap_micro_usd),
  check(not enabled or (cap_micro_usd is not null and price_revision is not null and price_checked_at is not null and
        price_expires_at is not null and price_expires_at>price_checked_at and price_expires_at<=price_checked_at+interval '24 hours'))
);
create table quiz_qa_private.deepseek_holds (
  id uuid primary key default gen_random_uuid(),
  reserved_at timestamptz not null default statement_timestamp(),
  held_micro_usd integer not null default 315893 check(held_micro_usd=315893),
  charged_upper_micro_usd integer check(charged_upper_micro_usd between 1 and 315893),
  settled_at timestamptz
);
insert into quiz_qa_private.deepseek_budget(id)values(1);
alter table quiz_qa_private.deepseek_budget enable row level security;
alter table quiz_qa_private.deepseek_holds enable row level security;
revoke all on quiz_qa_private.deepseek_budget,quiz_qa_private.deepseek_holds from public, anon, authenticated;

create function public.reserve_quiz_qa_deepseek(server_proof text, authorized_cap integer, revision text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  t timestamptz := statement_timestamp();
  today date := (t at time zone 'UTC')::date;
  hashed text;
  g quiz_qa_private.public_guest_capacity%rowtype;
  b quiz_qa_private.deepseek_budget%rowtype;
  hold_id uuid;
  amount constant integer := 315893;
begin
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$'
    or revision is distinct from 'deepseek-flash-1214-peak-030-120' or authorized_cap is null then
    return jsonb_build_object('status','deny');
  end if;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  -- Lock global capacity then lifetime ledger; all successful visits debit both atomically.
  select * into g from quiz_qa_private.public_guest_capacity where id=1 and enabled and server_proof_hash=hashed for update;
  if not found then return jsonb_build_object('status','deny');end if;
  select * into b from quiz_qa_private.deepseek_budget where id=1 and enabled for update;
  if not found then return jsonb_build_object('status','deny');end if;
  if b.cap_micro_usd is distinct from authorized_cap or b.price_revision is distinct from revision
     or b.price_checked_at>t or b.price_expires_at<=t then return jsonb_build_object('status','deny');end if;
  if (g.utc_day=today and g.calls>=g.daily_cap)
     or (g.last_claim is not null and g.last_claim>t-make_interval(secs=>g.cooldown_seconds)) then
    return jsonb_build_object('status','limit');
  end if;
  if b.committed_micro_usd+amount>b.cap_micro_usd then return jsonb_build_object('status','budget');end if;
  update quiz_qa_private.public_guest_capacity
     set utc_day=today,calls=case when g.utc_day=today then g.calls+1 else 1 end,last_claim=t where id=1;
  update quiz_qa_private.deepseek_budget set committed_micro_usd=committed_micro_usd+amount where id=1;
  insert into quiz_qa_private.deepseek_holds default values returning id into hold_id;
  return jsonb_build_object('status','reserved','id',hold_id);
end $$;

create function public.settle_quiz_qa_deepseek(server_proof text, reservation_id uuid, input_tokens integer, output_tokens integer) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare
  hashed text;
  amount integer;
  saved uuid;
begin
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$' or reservation_id is null
    or input_tokens is null or input_tokens not between 1 and 1048576
    or output_tokens is null or output_tokens not between 1 and 1100 then return false;end if;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  if not exists(select 1 from quiz_qa_private.public_guest_capacity where id=1 and server_proof_hash=hashed) then return false;end if;
  -- Same peak/uncached prices as reservation, rounded UP in integer micro-USD.
  amount := (input_tokens*3+output_tokens*12+9)/10;
  perform 1 from quiz_qa_private.deepseek_budget where id=1 for update;
  update quiz_qa_private.deepseek_holds set charged_upper_micro_usd=amount,settled_at=statement_timestamp()
      where id=reservation_id and settled_at is null returning id into saved;
  if saved is null then return false;end if;
  update quiz_qa_private.deepseek_budget set committed_micro_usd=committed_micro_usd-(315893-amount) where id=1;
  return true;
end $$;

revoke all on function public.reserve_quiz_qa_deepseek(text,integer,text), public.settle_quiz_qa_deepseek(text,uuid,integer,integer) from public, anon, authenticated;
grant execute on function public.reserve_quiz_qa_deepseek(text,integer,text), public.settle_quiz_qa_deepseek(text,uuid,integer,integer) to anon;
commit;
