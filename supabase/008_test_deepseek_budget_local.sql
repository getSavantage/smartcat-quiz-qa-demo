-- Disposable local Supabase only, after 001, 005 and 007; no provider use. Rolls back.
begin;
update quiz_qa_private.public_guest_capacity
  set enabled=true,server_proof_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),daily_cap=12,cooldown_seconds=1 where id=1;
update quiz_qa_private.deepseek_budget
  set enabled=true,cap_micro_usd=650000,price_revision='deepseek-flash-1214-peak-030-120',
      price_checked_at=statement_timestamp()-interval '1 minute',price_expires_at=statement_timestamp()+interval '1 hour' where id=1;
set local role anon;
do $$
declare r jsonb; ident uuid;
begin
 r:=public.reserve_quiz_qa_deepseek(repeat('z',64),650000,'deepseek-flash-1214-peak-030-120');
 if r->>'status'<>'deny' then raise exception 'bad proof accepted';end if;
 r:=public.reserve_quiz_qa_deepseek(repeat('a',64),649999,'deepseek-flash-1214-peak-030-120');
 if r->>'status'<>'deny' then raise exception 'unapproved cap accepted';end if;
 r:=public.reserve_quiz_qa_deepseek(repeat('a',64),650000,'deepseek-flash-1214-peak-030-120');
 if r->>'status'<>'reserved' then raise exception 'first reservation rejected';end if;
 ident:=(r->>'id')::uuid;
 if not public.settle_quiz_qa_deepseek(repeat('a',64),ident,1500,90) then raise exception 'valid settlement rejected';end if;
 if public.settle_quiz_qa_deepseek(repeat('a',64),ident,1500,90) then raise exception 'double settlement accepted';end if;
end $$;
reset role;
do $$ begin
 if (select committed_micro_usd from quiz_qa_private.deepseek_budget where id=1)<>558 then raise exception 'expected 558 micro-USD after settlement';end if;
end $$;
update quiz_qa_private.deepseek_budget set committed_micro_usd=650000-315892 where id=1;
update quiz_qa_private.public_guest_capacity set last_claim=statement_timestamp()-interval '1 minute' where id=1;
set local role anon;
do $$ begin
 if (public.reserve_quiz_qa_deepseek(repeat('a',64),650000,'deepseek-flash-1214-peak-030-120')->>'status')<>'budget' then raise exception 'lifetime cap exceeded';end if;
end $$;
rollback;
