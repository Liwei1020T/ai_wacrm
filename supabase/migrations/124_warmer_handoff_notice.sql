-- Owner decision 2026-12-12: the "a person will answer" notice sounds like a person and is not the same every time.
create or replace function app_private.handoff_notice(p_language text)
returns text language sql volatile set search_path = '' as $$
  select (case p_language
    when 'zh' then array[
      '好的，这个我请同事来帮您，稍等一下哦 🙏',
      '收到～我让同事跟您说比较清楚，麻烦等一下',
      '没问题，我找同事来回复您，请稍等一下 😊']
    when 'ms' then array[
      'Baik, saya minta rakan saya bantu ya. Tunggu sekejap 🙏',
      'Noted! Yang ni biar rakan saya terangkan, tunggu sikit ya',
      'Okey, nanti rakan saya balas. Tunggu sekejap ya 😊']
    else array[
      'Sure, let me get a teammate to help you with this. One moment 🙏',
      'Got it! A colleague can explain this better, hang on a bit',
      'No problem, I''ll ask someone from our team to reply to you shortly 😊']
  end)[1 + floor(random() * 3)::int]
$$;
