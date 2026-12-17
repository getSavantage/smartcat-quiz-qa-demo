-- Disposable local Supabase only after migrations 001 and 005. Rolls back.
begin;
update quiz_qa_private.public_guest_capacity
 set enabled=true,server_proof_hash=encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'),daily_cap=2,cooldown_seconds=5
 where id=1;
update quiz_qa_private.public_guest_route_capacity
 set enabled=true,daily_cap=1,cooldown_seconds=5 where model_id in ('openai/gpt-oss-120b','z-ai/glm-5.3:free');
set local role anon;
do $$ begin
 if public.claim_quiz_qa_public_guest(repeat('b',64),'openai/gpt-oss-120b')<>'deny' then raise exception 'wrong proof accepted';end if;
 if public.claim_quiz_qa_public_guest(repeat('a',64),'deepseek-flash')<>'deny' then raise exception 'paid route accepted';end if;
 if public.claim_quiz_qa_public_guest(repeat('a',64),'openai/gpt-oss-120b')<>'allow' then raise exception 'first claim failed';end if;
 if public.claim_quiz_qa_public_guest(repeat('a',64),'z-ai/glm-5.3:free')<>'limit' then raise exception 'global cooldown missing';end if;
end $$;
reset role;
update quiz_qa_private.public_guest_capacity set last_claim=statement_timestamp()-interval '10 seconds';
update quiz_qa_private.public_guest_route_capacity set last_claim=statement_timestamp()-interval '10 seconds' where model_id='openai/gpt-oss-120b';
set local role anon;
do $$ begin
 if public.claim_quiz_qa_public_guest(repeat('a',64),'openai/gpt-oss-120b')<>'limit' then raise exception 'route daily cap missing';end if;
 if public.claim_quiz_qa_public_guest(repeat('a',64),'z-ai/glm-5.3:free')<>'allow' then raise exception 'second route rejected';end if;
end $$;
reset role;
update quiz_qa_private.public_guest_capacity set last_claim=statement_timestamp()-interval '10 seconds';
update quiz_qa_private.public_guest_route_capacity set calls=0,last_claim=statement_timestamp()-interval '10 seconds' where model_id='openai/gpt-oss-120b';
set local role anon;
do $$ begin
 if public.claim_quiz_qa_public_guest(repeat('a',64),'openai/gpt-oss-120b')<>'limit' then raise exception 'global daily cap missing';end if;
end $$;
rollback;
