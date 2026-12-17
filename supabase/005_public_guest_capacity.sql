-- Proposed migration. Apply ONLY to the dedicated, approved Quiz QA project.
-- No users, raw quiz data, or active public access are created.
begin;
create table quiz_qa_private.public_guest_capacity(
  id smallint primary key check (id=1),
  server_proof_hash text check (server_proof_hash ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default false,
  daily_cap smallint not null default 12 check (daily_cap between 1 and 1000),
  cooldown_seconds smallint not null default 5 check (cooldown_seconds between 1 and 3600),
  utc_day date not null default (statement_timestamp() at time zone 'UTC')::date,
  calls smallint not null default 0 check (calls between 0 and 1000),
  last_claim timestamptz,
  check ((not enabled) or server_proof_hash is not null)
);
create table quiz_qa_private.public_guest_route_capacity(
  model_id text primary key check (model_id in ('gemini-4-hydrogen','openai/gpt-oss-120b','qwen/qwen3.8-27b','z-ai/glm-5.3:free','moonshotai/kimi-k3.1-pro')),
  enabled boolean not null default false,
  daily_cap smallint not null default 12 check (daily_cap between 1 and 1000),
  cooldown_seconds smallint not null default 5 check (cooldown_seconds between 1 and 3600),
  utc_day date not null default (statement_timestamp() at time zone 'UTC')::date,
  calls smallint not null default 0 check (calls between 0 and 1000),
  last_claim timestamptz
);
insert into quiz_qa_private.public_guest_capacity(id)values(1);
insert into quiz_qa_private.public_guest_route_capacity(model_id)values
 ('gemini-4-hydrogen'),('openai/gpt-oss-120b'),('qwen/qwen3.8-27b'),('z-ai/glm-5.3:free'),('moonshotai/kimi-k3.1-pro');
alter table quiz_qa_private.public_guest_capacity enable row level security;
alter table quiz_qa_private.public_guest_route_capacity enable row level security;
revoke all on quiz_qa_private.public_guest_capacity,quiz_qa_private.public_guest_route_capacity from public, anon, authenticated;

create function public.claim_quiz_qa_public_guest(server_proof text, target_model text) returns text
language plpgsql security definer set search_path=pg_catalog as $$
declare
  t timestamptz := statement_timestamp();
  today date := (t at time zone 'UTC')::date;
  hashed text;
  g quiz_qa_private.public_guest_capacity%rowtype;
  r quiz_qa_private.public_guest_route_capacity%rowtype;
begin
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$' then return 'deny';end if;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  -- Lock in stable order. Bad proofs cannot take either lock. A claim advances both counters or neither.
  select * into g from quiz_qa_private.public_guest_capacity where id=1 and enabled and server_proof_hash=hashed for update;
  if not found then return 'deny';end if;
  select * into r from quiz_qa_private.public_guest_route_capacity where model_id=target_model and enabled for update;
  if not found then return 'deny';end if;
  if (g.utc_day=today and g.calls>=g.daily_cap) or (r.utc_day=today and r.calls>=r.daily_cap)
    or (g.last_claim is not null and g.last_claim>t-make_interval(secs=>g.cooldown_seconds))
    or (r.last_claim is not null and r.last_claim>t-make_interval(secs=>r.cooldown_seconds))
    then return 'limit';end if;
  update quiz_qa_private.public_guest_capacity
    set utc_day=today,calls=case when g.utc_day=today then g.calls+1 else 1 end,last_claim=t where id=1;
  update quiz_qa_private.public_guest_route_capacity
    set utc_day=today,calls=case when r.utc_day=today then r.calls+1 else 1 end,last_claim=t where model_id=target_model;
  return 'allow';
end $$;

revoke all on function public.claim_quiz_qa_public_guest(text,text) from public, anon, authenticated;
grant execute on function public.claim_quiz_qa_public_guest(text,text) to anon;
commit;
