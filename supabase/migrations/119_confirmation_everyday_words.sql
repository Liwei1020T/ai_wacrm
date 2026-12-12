-- 119_confirmation_everyday_words (owner decision, 11 December 2026)
--
-- Parents agree in everyday words ("好的", "可以", "ok lah", "boleh", 👍), so those confirm
-- the summary too. The whole message must still be agreement plus polite particles: a
-- question mark, a refusal emoji or any other word (a negation, a change) does not confirm.
-- Everything else about the gate is unchanged: any other message after the summary blocks it.

create or replace function app_private.is_confirmation(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  with t as (
    select coalesce(p_text, '') as raw, regexp_replace(lower(coalesce(p_text, '')),
      '[[:space:][:punct:]。！，、～←-⇿⌀-⏿①-➿⤀-⥿⬀-⯿〰〽㊗㊙︎️‍\U0001F000-\U0001FAFF]+',
      '', 'g') as words
  ), v as (
    select '确认|確認|好的|好|可以|行|对|對|是的|没问题|沒問題|没错|沒錯|正确|正確|confirmed|confirm|okay|okey|okie|ok|yes|yeah|yea|yup|yep|sure|correct|alright|noproblem|can|betul|boleh|sahkan|setuju|baik|yaa|ya' as agree,
      '我|预约|預約|的|了|啊|啦|哦|喔|嗯|呀|噢|咯|谢谢你|谢谢|謝謝|感谢|thankyou|thanks|tq|terimakasih|please|pls|lah|la|saya|i' as filler
  )
  select raw !~ '[?？❓❔❌✖⛔\U0001F44E\U0001F645\U0001F6AB]'
    and words <> '对了' and words <> '對了'  -- "by the way", not "yes"
    and (words ~ ('^(' || filler || ')*(' || agree || ')(' || agree || '|' || filler || ')*$')
      or (words = '' and raw ~ '[✅\U0001F44C\U0001F44D\U0001F646]'))
  from t, v;
$$;

-- "好的" followed by a separate "谢谢" is still a yes: thanks sent right after a confirmation
-- of the current summary counts with it. Thanks on its own never confirms.
create or replace function app_private.capture_inbound_confirmation()
returns trigger language plpgsql set search_path = '' as $$
declare
  body text;
begin
  select m.content_text, coalesce(app_private.is_confirmation(m.content_text), false)
    into body, new.confirmation_verified
  from public.messages m
  join public.conversations c on c.id = m.conversation_id
  where m.id = new.message_id and c.id = new.conversation_id and c.account_id = new.account_id
    and m.sender_type = 'customer' and m.content_type = 'text' and m.reply_to_message_id is null;
  new.confirmation_verified := coalesce(new.confirmation_verified, false);
  if not new.confirmation_verified and regexp_replace(lower(coalesce(body, '')),
      '[[:space:][:punct:]。！，、～☀-➿️‍\U0001F000-\U0001FAFF]+', '', 'g')
      ~ '^(谢谢你|谢谢|謝謝|感谢|thankyou|thanks|tq|terimakasih)(啊|啦|哦|lah|la)?$' then
    new.confirmation_verified := coalesce((
      select e.confirmation_verified and e.received_at > o.sent_at
      from app_private.inbound_processing_events e
      join app_private.booking_drafts d on d.conversation_id = e.conversation_id and d.status = 'AWAITING_CONFIRMATION'
      join app_private.ai_reply_outbox o on o.id = d.confirmation_outbound_id
      where e.conversation_id = new.conversation_id
      order by e.received_at desc, e.message_id desc limit 1), false);
  end if;
  return new;
end;
$$;
