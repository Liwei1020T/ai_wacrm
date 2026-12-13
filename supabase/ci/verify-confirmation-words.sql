-- 118/119: everyday agreement confirms; questions, refusals and changes never do.
do $$
declare
  t text;
begin
  foreach t in array array['确认', '确认😭', 'CONFIRM 👍', '✅ confirm', '確認🙏🏻', 'sahkan ❤️', 'Yes, confirm.', 'I confirm',
      '好', '好的', '好的谢谢', '可以', '可以的', '没问题', '对的', 'ok', 'OK lah', 'okay thank you', 'can', 'boleh',
      'ya betul', 'baik, terima kasih', '👍', '👌🏻', '✅'] loop
    if not app_private.is_confirmation(t) then raise exception 'not accepted as confirmation: %', t; end if;
  end loop;
  if app_private.agrees_to('CANCEL','👍') or app_private.agrees_to('RESCHEDULE','确认取消')
    or not app_private.agrees_to('RESCHEDULE','确认改期') or not app_private.agrees_to('CANCEL','Sahkan pembatalan')
    then raise exception 'Wrong action confirmation'; end if;
  foreach t in array array['预约好了','可以预约','Can I','can i please','我可以预约','👍🤔','😭', '👎', 'ok 👎', '❌', '不确认', '不可以', '确认吗', '可以？', 'ok?', '好像不行', '对不起', '对了',
      'confirm later', 'ok but change time', 'tak boleh', '好的 可以换星期日吗', '谢谢', '嗯', 'no', '', null] loop
    if app_private.is_confirmation(t) then raise exception 'wrongly accepted as confirmation: %', t; end if;
  end loop;
end;
$$;
