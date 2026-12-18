-- Disposable local database only, after 005, 009 and 010; no provider use. Rolls back.
begin;
update quiz_qa_private.public_guest_capacity
  set enabled=true,server_proof_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),daily_cap=12,cooldown_seconds=5 where id=1;
set local role anon;
do $$
declare r jsonb; ident uuid; ids uuid[] := '{}'; i integer;
begin
 if (public.reserve_quiz_qa_haiku(repeat('z',64),'haiku-5.5-or-1218-in010-out050')->>'status')<>'deny' then raise exception 'bad proof accepted'; end if;
 if (public.reserve_quiz_qa_haiku(repeat('a',64),'other-rev')->>'status')<>'deny' then raise exception 'wrong price revision accepted'; end if;
 -- 20 back-to-back reservations (Check all) are not blocked by the 12/day + cooldown guest counter.
 for i in 1..20 loop
  r := public.reserve_quiz_qa_haiku(repeat('a',64),'haiku-5.5-or-1218-in010-out050');
  if r->>'status'<>'reserved' then raise exception 'reservation % rejected: %', i, r; end if;
  ids := ids || (r->>'id')::uuid;
 end loop;
 foreach ident in array ids loop
  -- 6000 input + 800 output tokens = 600 + 400 = 1000 micro-USD
  if not public.settle_quiz_qa_haiku(repeat('a',64),ident,6000,800) then raise exception 'valid settlement rejected'; end if;
 end loop;
 if public.settle_quiz_qa_haiku(repeat('a',64),ids[1],1,1) then raise exception 'double settlement accepted'; end if;
 -- Rounds up and never below the reported provider cost.
 r := public.reserve_quiz_qa_haiku(repeat('a',64),'haiku-5.5-or-1218-in010-out050');
 if not public.settle_quiz_qa_haiku(repeat('a',64),(r->>'id')::uuid,1,1,null) then raise exception 'tiny settlement rejected'; end if;
end $$;
reset role;
do $$ begin
 if (select committed_micro_usd from quiz_qa_private.haiku_budget where id=1)<>20001 then raise exception 'expected 20001 micro-USD, got %',(select committed_micro_usd from quiz_qa_private.haiku_budget); end if;
 if (select calls from quiz_qa_private.public_guest_capacity where id=1)<>0 then raise exception 'guest counter must not move'; end if;
end $$;
-- History: anon can read, cannot insert; RPC needs fresh unused charged holds.
set local role anon;
do $$
declare ids uuid[]; r jsonb; one jsonb := '{"qid":"q01","issue_type":"none","verdict":"ok","reason":"Same test.","fix":null}';
        two jsonb := '{"qid":"q02","issue_type":"word_repeat_giveaway","verdict":"check","reason":"Echo.","fix":{"field":"stem","text":"x"}}';
begin
 begin insert into public.quiz_qa_runs(model,source_label,question_count,flagged_count,duration_ms,cost_micro_usd,results)
       values ('anthropic/claude-haiku-5.5','x',1,0,1,0,'[{}]'); raise exception 'anon insert allowed';
 exception when insufficient_privilege then null; end;
 begin perform 1 from quiz_qa_private.haiku_holds; raise exception 'anon read private holds';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
create temp table pick as select array_agg(id order by reserved_at, id) ids from (select id, reserved_at from quiz_qa_private.haiku_holds where charged_micro_usd=1000 order by reserved_at, id limit 2) h;
grant select on pick to anon;
set local role anon;
do $$
declare ids uuid[] := (select ids from pick); r jsonb;
        res jsonb := '[{"qid":"q01","issue_type":"none","verdict":"ok","reason":"Same test.","fix":null},
                       {"qid":"q02","issue_type":"word_repeat_giveaway","verdict":"check","reason":"Echo.","fix":{"field":"stem","text":"x"}}]';
begin
 if (public.record_quiz_qa_run(repeat('b',64),ids,'anthropic/claude-haiku-5.5','quiz.xlsx',1500,res)->>'status')<>'deny' then raise exception 'bad proof recorded'; end if;
 if (public.record_quiz_qa_run(repeat('a',64),ids,'anthropic/claude-haiku-5.5','<script>',1500,res)->>'status')<>'invalid' then raise exception 'bad label recorded'; end if;
 if (public.record_quiz_qa_run(repeat('a',64),ids[1:1],'anthropic/claude-haiku-5.5','quiz.xlsx',1500,res)->>'status')<>'invalid' then raise exception 'count mismatch recorded'; end if;
 if (public.record_quiz_qa_run(repeat('a',64),array[ids[1],ids[1]],'anthropic/claude-haiku-5.5','quiz.xlsx',1500,res)->>'status')<>'invalid' then raise exception 'duplicate ids recorded'; end if;
 if (public.record_quiz_qa_run(repeat('a',64),array[ids[1],gen_random_uuid()],'anthropic/claude-haiku-5.5','quiz.xlsx',1500,res)->>'status')<>'stale' then raise exception 'unknown hold recorded'; end if;
 r := public.record_quiz_qa_run(repeat('a',64),ids,'anthropic/claude-haiku-5.5','quiz.xlsx + quiz_ru.xlsx',1500,res);
 if r->>'status'<>'recorded' then raise exception 'valid run rejected: %', r; end if;
 if (public.record_quiz_qa_run(repeat('a',64),ids,'anthropic/claude-haiku-5.5','again',1500,res)->>'status')<>'stale' then raise exception 'holds reused'; end if;
 if (select count(*) from public.quiz_qa_runs where question_count=2 and flagged_count=1 and cost_micro_usd=2000)<>1 then raise exception 'run not readable or wrong totals'; end if;
end $$;
reset role;
-- Budget exhaustion: with less than one hold left, reservations are refused as 'budget'.
update quiz_qa_private.haiku_budget set committed_micro_usd=200000-3686, window_start=null, window_calls=0 where id=1;
set local role anon;
do $$ begin
 if (public.reserve_quiz_qa_haiku(repeat('a',64),'haiku-5.5-or-1218-in010-out050')->>'status')<>'budget' then raise exception 'lifetime cap exceeded'; end if;
end $$;
reset role;
-- Burst limit: 60 reservations per minute.
update quiz_qa_private.haiku_budget set committed_micro_usd=0, window_start=statement_timestamp(), window_calls=60 where id=1;
set local role anon;
do $$ begin
 if (public.reserve_quiz_qa_haiku(repeat('a',64),'haiku-5.5-or-1218-in010-out050')->>'status')<>'limit' then raise exception 'burst limit missing'; end if;
end $$;
reset role;
rollback;
