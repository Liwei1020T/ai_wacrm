-- 118_confirmation_ignores_emoji
--
-- A parent who replies "确认😭" or "CONFIRM 👍" meant to confirm. The matcher already drops
-- spaces and punctuation; it now also drops emoji (pictographs, symbols, flags, skin tones,
-- variation selectors and joiners). The accepted words are unchanged, so any other text
-- still does not confirm.

create or replace function app_private.is_confirmation(p_text text)
returns boolean language sql immutable set search_path = '' as $$
  select regexp_replace(lower(coalesce(p_text, '')),
    '[[:space:][:punct:]。！，、～←-⇿⌀-⏿①-➿⤀-⥿⬀-⯿〰〽㊗㊙︎️‍\U0001F000-\U0001FAFF]+',
    '', 'g') = any (array[
    'confirm', 'confirmed', 'iconfirm', 'yesconfirm', 'yesiconfirm',
    '确认', '確認', '我确认', '我確認', '确认预约', '確認預約',
    'sahkan', 'yasahkan', 'sayasahkan', 'yaconfirm']);
$$;
