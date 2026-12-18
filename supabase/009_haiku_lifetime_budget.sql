-- Lifetime spend cap for the public Claude Haiku 5.5 route (OpenRouter). Requires 005 (public_guest_capacity
-- with the server proof hash set and enabled). Apply to the dedicated Quiz QA project only.
--
-- Cap: 200000 micro-USD ($0.20) total, fixed by check constraint; raising it needs a new migration.
-- Price (https://openrouter.ai/api/v1/models, anthropic/claude-haiku-5.5, checked 2026-12-18):
--   input $0.10 / 1M tokens = 1/10 micro-USD per token; output $0.50 / 1M tokens = 5/10 micro-USD per token.
--   Revision string 'haiku-5.5-or-1218-in010-out050' must equal HAIKU_PRICE_REV in lib/haiku-budget.mjs.
-- Hold per request: 16384 input + 4096 output tokens = ceil((16384 + 4096*5)/10) = 3687 micro-USD.
-- Settlement charges actual tokens rounded UP (and never less than the provider-reported cost).
-- The shared 12/day + cooldown counter (005) is NOT used for this route; the dollar cap plus a
-- 60-reservations-per-minute burst limit are the limiters, so a 20-question "Check all" fits.
begin;
create table quiz_qa_private.haiku_budget (
  id smallint primary key check (id=1),
  enabled boolean not null default true,
  cap_micro_usd integer not null default 200000 check (cap_micro_usd=200000),
  committed_micro_usd integer not null default 0 check (committed_micro_usd between 0 and 200000),
  price_revision text not null default 'haiku-5.5-or-1218-in010-out050' check (price_revision='haiku-5.5-or-1218-in010-out050'),
  window_start timestamptz,
  window_calls integer not null default 0 check (window_calls between 0 and 60),
  check (committed_micro_usd<=cap_micro_usd)
);
create table quiz_qa_private.haiku_holds (
  id uuid primary key default gen_random_uuid(),
  reserved_at timestamptz not null default statement_timestamp(),
  held_micro_usd integer not null default 3687 check (held_micro_usd=3687),
  charged_micro_usd integer check (charged_micro_usd between 0 and 200000),
  settled_at timestamptz,
  check ((settled_at is null)=(charged_micro_usd is null))
);
create index haiku_holds_reserved_at on quiz_qa_private.haiku_holds(reserved_at);
insert into quiz_qa_private.haiku_budget(id) values (1);
alter table quiz_qa_private.haiku_budget enable row level security;
alter table quiz_qa_private.haiku_holds enable row level security;
revoke all on quiz_qa_private.haiku_budget, quiz_qa_private.haiku_holds from public, anon, authenticated;

create function public.reserve_quiz_qa_haiku(server_proof text, revision text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  t timestamptz := statement_timestamp();
  hashed text;
  b quiz_qa_private.haiku_budget%rowtype;
  hold_id uuid;
  amount constant integer := 3687;
  fresh_window boolean;
begin
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$' or revision is distinct from 'haiku-5.5-or-1218-in010-out050' then
    return jsonb_build_object('status','deny');
  end if;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  perform 1 from quiz_qa_private.public_guest_capacity where id=1 and enabled and server_proof_hash=hashed;
  if not found then return jsonb_build_object('status','deny'); end if;
  -- Single-row lock serializes all reservations and settlements: concurrent requests cannot overshoot.
  select * into b from quiz_qa_private.haiku_budget where id=1 and enabled for update;
  if not found or b.price_revision is distinct from revision then return jsonb_build_object('status','deny'); end if;
  fresh_window := b.window_start is null or b.window_start<=t-interval '1 minute';
  if not fresh_window and b.window_calls>=60 then return jsonb_build_object('status','limit'); end if;
  if b.committed_micro_usd+amount>b.cap_micro_usd then return jsonb_build_object('status','budget'); end if;
  update quiz_qa_private.haiku_budget
     set committed_micro_usd=committed_micro_usd+amount,
         window_start=case when fresh_window then t else window_start end,
         window_calls=case when fresh_window then 1 else window_calls+1 end
   where id=1;
  insert into quiz_qa_private.haiku_holds default values returning id into hold_id;
  return jsonb_build_object('status','reserved','id',hold_id);
end $$;

create function public.settle_quiz_qa_haiku(server_proof text, reservation_id uuid, input_tokens integer, output_tokens integer,
                                             cost_micro_usd integer default null) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
declare
  hashed text;
  amount bigint;
  held integer;
begin
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$' or reservation_id is null
    or input_tokens is null or input_tokens not between 0 and 2000000
    or output_tokens is null or output_tokens not between 0 and 2000000
    or (cost_micro_usd is not null and cost_micro_usd not between 0 and 1000000) then return false; end if;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  if not exists(select 1 from quiz_qa_private.public_guest_capacity where id=1 and server_proof_hash=hashed) then return false; end if;
  -- Integer micro-USD rounded up; never below the provider-reported cost.
  amount := greatest((input_tokens::bigint*1 + output_tokens::bigint*5 + 9)/10, coalesce(cost_micro_usd,0));
  amount := least(amount, 200000);
  perform 1 from quiz_qa_private.haiku_budget where id=1 for update;
  update quiz_qa_private.haiku_holds set charged_micro_usd=amount, settled_at=statement_timestamp()
   where id=reservation_id and settled_at is null returning held_micro_usd into held;
  if held is null then return false; end if;
  -- If actual usage ever exceeded the hold, the ledger saturates at the cap (budget then reads as used up).
  update quiz_qa_private.haiku_budget
     set committed_micro_usd=least(cap_micro_usd, greatest(0, committed_micro_usd-held+amount::integer)) where id=1;
  return true;
end $$;

revoke all on function public.reserve_quiz_qa_haiku(text,text), public.settle_quiz_qa_haiku(text,uuid,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.reserve_quiz_qa_haiku(text,text), public.settle_quiz_qa_haiku(text,uuid,integer,integer,integer) to anon;
commit;
