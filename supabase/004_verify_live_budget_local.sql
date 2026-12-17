-- Disposable LOCAL Supabase only, after reviewing/applying 001 and 003. No production test.
begin;
insert into auth.users (id) values ('f64d22f2-9b0d-4c39-912b-98fb822cab1d');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"f64d22f2-9b0d-4c39-912b-98fb822cab1d","is_anonymous":false}',true);
do $$ begin
  if public.claim_quiz_qa_live_check() is distinct from true then raise exception 'first claim failed'; end if;
  if public.claim_quiz_qa_live_check() is distinct from false then raise exception 'cooldown missing'; end if;
end $$;
reset role;
update quiz_qa_private.live_check_budget set calls=12,last_at=statement_timestamp()-interval '1 minute'
 where owner_id='f64d22f2-9b0d-4c39-912b-98fb822cab1d';
set local role authenticated;
do $$ begin
  if public.claim_quiz_qa_live_check() is distinct from false then raise exception 'daily cap missing'; end if;
end $$;
select set_config('request.jwt.claims','{"sub":"f64d22f2-9b0d-4c39-912b-98fb822cab1d","is_anonymous":true}',true);
do $$ begin
  if public.claim_quiz_qa_live_check() is distinct from false then raise exception 'anonymous claim allowed'; end if;
end $$;
rollback;
