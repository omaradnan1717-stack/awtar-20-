begin;
create function public.awtar_cash_correct(p_request uuid,p_id uuid,p_before jsonb,p_amount bigint,p_item text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 manager public.awtar_users;
 s jsonb;
 old_entry jsonb;
 corrected jsonb;
 snapshot jsonb;
 input jsonb;
 prior public.awtar_audit;
 idx integer;
 matches bigint;
begin
 select * into manager from public.awtar_users where user_id=auth.uid() and role='admin';
 if not found then raise exception 'التعديل للمدير فقط' using errcode='42501'; end if;
 if p_request is null or p_id is null or jsonb_typeof(p_before) is distinct from 'object'
   or p_amount is null or p_amount not between 1 and 9007199254740991
   or coalesce(length(trim(p_item)),0) not between 1 and 100
   or coalesce(length(trim(p_note)),0) not between 1 and 300
 then raise exception 'تحقق من المبلغ واسم المادة والتفاصيل'; end if;
 input := jsonb_build_object('amount',p_amount,'category',trim(p_item),'note',trim(p_note));
 select data into s from public.awtar_state where id=1 for update;
 if s is null then raise exception 'السجل غير متاح'; end if;
 select * into prior from public.awtar_audit where id=p_request;
 if found then
   if prior.actor is distinct from manager.user_id or prior.action is distinct from 'cash_correct'
      or prior.payload->>'entryId' is distinct from p_id::text
      or prior.payload->'before' is distinct from p_before or prior.payload->'input' is distinct from input
   then raise exception 'رقم المحاولة مستخدم ببيانات مختلفة'; end if;
   return prior.payload->'after';
 end if;
 select count(*), min((n-1)::integer) into matches,idx
 from jsonb_array_elements(s->'entries') with ordinality as a(e,n)
 where e->>'id'=p_id::text;
 if matches<>1 then raise exception 'المصروف غير موجود أو السجل غير فريد. حدّث الكشف.'; end if;
 old_entry := s->'entries'->idx;
 if old_entry->>'type' is distinct from 'expense'
    or old_entry->>'method' is distinct from 'نقدي'
    or old_entry->>'fundId' is distinct from 'daily_cash_3000000'
 then raise exception 'هذا التعديل مخصص للصرف اليومي النقدي'; end if;
 snapshot := jsonb_build_object('date',old_entry->>'date','amount',(old_entry->>'amount')::numeric,
   'category',coalesce(old_entry->>'category',''),'note',coalesce(old_entry->>'note',''),
   'editVersion',old_entry->>'expenseEditVersion');
 if snapshot is distinct from p_before then
   raise exception 'الصرفية تغيّرت بجهاز ثاني. حدّث الكشف وافتحها من جديد.';
 end if;
 if (snapshot-'date'-'editVersion')=input then return old_entry; end if;
 corrected := old_entry || input || jsonb_build_object('expenseEditVersion',p_request);
 s := jsonb_set(s,array['entries',idx::text],corrected);
 s := public.awtar_daily_reconcile(s,(now() at time zone 'Asia/Baghdad')::date);
 update public.awtar_state set data=s,revision=revision+1 where id=1;
 insert into public.awtar_audit(id,actor,actor_name,action,payload)
 values(p_request,manager.user_id,manager.name,'cash_correct',
   jsonb_build_object('entryId',p_id,'before',snapshot,'input',input,'after',corrected));
 return corrected;
end $fn$;
revoke all on function public.awtar_cash_correct(uuid,uuid,jsonb,bigint,text,text) from public,anon,authenticated;
grant execute on function public.awtar_cash_correct(uuid,uuid,jsonb,bigint,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
