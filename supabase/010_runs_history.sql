-- Public History of "Check all" runs. Requires 009. No API keys, IPs, or user identifiers are stored.
-- Anyone (anon) can read; nobody can insert directly. Rows are inserted only by record_quiz_qa_run,
-- which needs the server proof and fresh, unused Haiku budget holds (one per checked question).
begin;
create table public.quiz_qa_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default statement_timestamp(),
  model text not null check (model in ('anthropic/claude-haiku-5.5')),
  source_label text not null check (char_length(source_label) between 1 and 120 and source_label !~ '[[:cntrl:]<>]'),
  question_count integer not null check (question_count between 1 and 100),
  flagged_count integer not null check (flagged_count between 0 and 100 and flagged_count<=question_count),
  duration_ms integer not null check (duration_ms between 0 and 3600000),
  cost_micro_usd integer not null check (cost_micro_usd between 0 and 200000),
  results jsonb not null check (jsonb_typeof(results)='array' and jsonb_array_length(results)=question_count
                                and octet_length(results::text)<=196608)
);
create index quiz_qa_runs_created_at on public.quiz_qa_runs(created_at desc);
alter table public.quiz_qa_runs enable row level security;
revoke all on public.quiz_qa_runs from public, anon, authenticated;
grant select on public.quiz_qa_runs to anon, authenticated;
create policy quiz_qa_runs_public_read on public.quiz_qa_runs for select to anon, authenticated using (true);

-- Each hold can back at most one run.
alter table quiz_qa_private.haiku_holds add column run_id uuid references public.quiz_qa_runs(id) on delete set null;

create function public.record_quiz_qa_run(server_proof text, receipt_ids uuid[], run_model text, run_label text,
                                          run_duration_ms integer, run_results jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare
  t timestamptz := statement_timestamp();
  hashed text;
  n integer := coalesce(cardinality(receipt_ids),0);
  item jsonb;
  locked integer;
  spent integer;
  flagged integer;
  new_id uuid;
begin
  -- Sequential checks (no reliance on OR evaluation order); anything unexpected is 'invalid'.
  if server_proof is null or server_proof !~ '^[a-f0-9]{64}$' or n not between 1 and 100 then
    return jsonb_build_object('status','invalid'); end if;
  if (select count(distinct x) from unnest(receipt_ids) x)<>n then return jsonb_build_object('status','invalid'); end if;
  if not coalesce(run_model='anthropic/claude-haiku-5.5' and char_length(run_label) between 1 and 120
      and run_label !~ '[[:cntrl:]<>]' and run_duration_ms between 0 and 3600000, false) then
    return jsonb_build_object('status','invalid'); end if;
  if run_results is null or jsonb_typeof(run_results)<>'array' then return jsonb_build_object('status','invalid'); end if;
  if jsonb_array_length(run_results)<>n or octet_length(run_results::text)>196608 then
    return jsonb_build_object('status','invalid'); end if;
  for item in select value from jsonb_array_elements(run_results) loop
    if jsonb_typeof(item)<>'object' then return jsonb_build_object('status','invalid'); end if;
    if not coalesce((select array_agg(k order by k) from jsonb_object_keys(item) k)=array['fix','issue_type','qid','reason','verdict']
        and jsonb_typeof(item->'qid')='string' and char_length(item->>'qid') between 1 and 32
        and jsonb_typeof(item->'verdict')='string' and item->>'verdict' in ('ok','check')
        and jsonb_typeof(item->'issue_type')='string' and char_length(item->>'issue_type')<=40
        and jsonb_typeof(item->'reason')='string' and char_length(item->>'reason')<=400
        and jsonb_typeof(item->'fix') in ('null','object')
        and octet_length((item->'fix')::text)<=2048, false) then
      return jsonb_build_object('status','invalid');
    end if;
  end loop;
  hashed := encode(sha256(convert_to(server_proof,'UTF8')),'hex');
  perform 1 from quiz_qa_private.public_guest_capacity where id=1 and enabled and server_proof_hash=hashed;
  if not found then return jsonb_build_object('status','deny'); end if;
  -- Lock the holds; all must be fresh (2 h), charged (a real dispatch happened) and not yet used by a run.
  select count(*), coalesce(sum(coalesce(charged_micro_usd,held_micro_usd)),0) into locked, spent from (
    select charged_micro_usd, held_micro_usd from quiz_qa_private.haiku_holds
     where id = any(receipt_ids) and run_id is null and reserved_at>t-interval '2 hours'
       and coalesce(charged_micro_usd,held_micro_usd)>0
     for update) h;
  if locked<>n then return jsonb_build_object('status','stale'); end if;
  select count(*) into flagged from jsonb_array_elements(run_results) e where e->>'verdict'<>'ok';
  insert into public.quiz_qa_runs(model,source_label,question_count,flagged_count,duration_ms,cost_micro_usd,results)
    values (run_model,run_label,n,flagged,run_duration_ms,least(spent,200000),run_results) returning id into new_id;
  update quiz_qa_private.haiku_holds set run_id=new_id where id = any(receipt_ids);
  return jsonb_build_object('status','recorded','id',new_id);
end $$;

revoke all on function public.record_quiz_qa_run(text,uuid[],text,text,integer,jsonb) from public, anon, authenticated;
grant execute on function public.record_quiz_qa_run(text,uuid[],text,text,integer,jsonb) to anon;
commit;
