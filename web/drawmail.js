// The draw's emails (draw.mjs), in the player's language: t is that language's (draw.mjs, translator). Kept as a page
// file so the translation tables carry its texts (web/README.md, "Languages"). Each email is HTML (a card: the site's
// name, an emblem, a heading, the text, a button; tables and inline styles, as mail apps need them) with its plain
// text beside it, for the apps that show no HTML.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const C = { page: '#0b0d10', card: '#151a20', line: '#29313b', text: '#e8ebef', muted: '#97a2af', accent: '#35b673', gold: '#f2c14e' };
const FONT = 'font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif;';

// { emblem, title, lead, paras: [text], box: { title, text }, after: [text] (below the box), perks: [{ title, text }], button: { label, href }, note, sign, footer }
// button2: a second button beside the first, outlined (the first stays the main one).
// stop: { label, href }, a link under the footer that ends these emails (the news).
export function card({ emblem, title, lead, paras = [], box = null, after = [], perks = [], perksTitle = '', cta = '', button, button2 = null, note, sign, footer, preheader, stop = null }) {
  const p = (s, style = '') => `<p style="margin:0 0 14px;${FONT}font-size:15px;line-height:1.6;color:${C.muted};${style}">${esc(s)}</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader ?? lead ?? '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};"><tr><td align="center" style="padding:32px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
    <tr><td style="padding:0 4px 14px;${FONT}font-size:14px;font-weight:700;letter-spacing:.04em;color:${C.text};">CM 01/02 <span style="color:${C.accent};">Web</span></td></tr>
    <tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:16px;padding:36px 32px 28px;">
      <div style="height:4px;width:56px;background:${C.accent};border-radius:2px;margin:0 0 24px;"></div>
      <div style="${FONT}font-size:44px;line-height:1;margin:0 0 16px;">${emblem}</div>
      <h1 style="margin:0 0 10px;${FONT}font-size:26px;line-height:1.25;font-weight:700;color:${C.text};">${esc(title)}</h1>
      ${lead ? `<p style="margin:0 0 18px;${FONT}font-size:17px;line-height:1.5;font-weight:600;color:${C.gold};">${esc(lead)}</p>` : ''}
      ${paras.map((s) => p(s)).join('')}
      ${box ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px;"><tr><td style="background:#1b2a22;border:1px solid ${C.accent};border-radius:12px;padding:14px 16px;">
        <div style="${FONT}font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${C.accent};margin:0 0 4px;">${esc(box.title)}</div>
        <div style="${FONT}font-size:16px;line-height:1.5;font-weight:600;color:${C.text};">${esc(box.text)}</div>
        ${box.sub ? `<div style="${FONT}font-size:13px;line-height:1.5;color:${C.muted};margin-top:4px;">${esc(box.sub)}</div>` : ''}</td></tr></table>` : ''}
      ${after.map((s) => p(s)).join('')}
      ${perks.length ? `${perksTitle ? `<div style="${FONT}font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${C.muted};margin:0 0 8px;">${esc(perksTitle)}</div>` : ''}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">${perks.map((k) => `<tr><td valign="top" style="padding:6px 12px 6px 0;${FONT}font-size:16px;color:${C.accent};">✓</td>
        <td style="padding:6px 0;"><div style="${FONT}font-size:15px;font-weight:600;color:${C.text};">${esc(k.title)}</div><div style="${FONT}font-size:14px;line-height:1.5;color:${C.muted};">${esc(k.text)}</div></td></tr>`).join('')}</table>` : ''}
      ${cta ? p(cta, `color:${C.text};`) : ''}
      ${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;"><tr><td style="background:${C.accent};border-radius:10px;">
        <a href="${esc(button.href)}" style="display:inline-block;padding:13px 26px;${FONT}font-size:16px;font-weight:700;color:#06140c;text-decoration:none;border-radius:10px;">${esc(button.label)}</a></td>${button2 ? `<td style="width:10px;"></td><td style="border:2px solid ${C.accent};border-radius:10px;">
        <a href="${esc(button2.href)}" style="display:inline-block;padding:11px 22px;${FONT}font-size:16px;font-weight:700;color:${C.accent};text-decoration:none;border-radius:10px;">${esc(button2.label)}</a></td>` : ''}</tr></table>` : ''}
      ${note ? p(note, 'font-size:13px;') : ''}
      ${sign ? `<p style="margin:18px 0 0;${FONT}font-size:15px;color:${C.text};">${esc(sign)}</p>` : ''}
    </td></tr>
    <tr><td style="padding:16px 8px 0;${FONT}font-size:12px;line-height:1.5;color:${C.muted};text-align:center;">${esc(footer)}${stop ? `<br><a href="${esc(stop.href)}" style="color:${C.muted};text-decoration:underline;">${esc(stop.label)}</a>` : ''}</td></tr>
  </table>
</td></tr></table></body></html>`;
}

// What Club Legend gives, each with what it means for the player.
// withSteps: the Scout's perk also says where to find it (the welcome and the winner's email; the sign-up one is for
// players who are not members yet).
const perksOf = (t, withSteps = false) => [
  { title: t('Early access'), text: t('New seasons, databases and features before everyone else.') },
  { title: t('Cloud Saves'), text: t('Your saved games on every device, backed up after each save.') },
  { title: t('The full Scout'), text: t('Search every player of your career by attributes, age and potential, with every match shown.')
    + (withSteps ? ` ${t('Sign in with the Google account that shows your membership under Account. Then go to Saved games → ⋯ next to your save → Edit in Squad Hub → Scout.')}` : '') },
];
const perksText = (t, withSteps = false) => perksOf(t, withSteps).map((k) => `- ${k.title}: ${k.text}`).join('\n');

export function winnerMail(t, { name, month, from, until, site }) {
  const title = t('You won a month of Club Legend');
  const lead = t('Congratulations, {name}!', { name });
  const body = t('You won the draw of {month} on CM 01/02 Web: your account has Club Legend until {date}, with early access to new seasons and features, Cloud Saves and the full Scout.', { month, date: until });
  const box = { title: t('Your prize'), text: t('Club Legend from {from} to {date} (30 days)', { from, date: until }),
    sub: t('It is on your account already, and ends by itself: nothing to cancel, nothing to pay.') };
  const how = t('Open {site} and sign in with this Google account to use it.', { site });
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because you joined the monthly draw on {site}.', { site });
  return {
    subject: title,
    text: [lead, body, `${box.title}: ${box.text}. ${box.sub}`, `${t('What Club Legend gives')}:\n${perksText(t, true)}`, how, sign].join('\n\n'),
    html: card({ emblem: '🏆', title, lead, paras: [body], box, perks: perksOf(t, true), perksTitle: t('What Club Legend gives'),
      button: { label: t('Open CM 01/02'), href: site }, note: how, sign, footer, preheader: box.text }),
  };
}
// After a draw, to the players in it who asked for news (draw.mjs announce): who won, that they are in the next draw
// already, and how to be a Club Legend now. stopUrl ends these emails (the entry stays).
export function resultsMail(t, { name, winner, month, next, email, joinUrl, site, stopUrl }) {
  const title = t('The {month} draw: {name} won', { month, name: winner });
  const lead = t('Thank you for taking part, {name}!', { name });
  const body = t('{name} won a month of Club Legend in the {month} draw on CM 01/02 Web.', { name: winner, month });
  const box = { title: t('The next draw'), text: t('On {date}. You are in it already: nothing to do.', { date: next }),
    sub: t('Each month one player wins a month of Club Legend.') };
  const cta = t("Don't want to wait? Become a Club Legend on Buy Me a Coffee with this account's email, {email}: your level turns on by itself.", { email });
  const sign = t('The CM 01/02 Web team');
  const footer = t('You get this email because you joined the monthly draw on {site} and asked for news by email.', { site });
  const stop = { label: t('Stop these emails'), href: stopUrl };
  return {
    subject: title,
    text: [lead, body, `${box.title}: ${box.text} ${box.sub}`, `${t('What Club Legend gives')}:\n${perksText(t)}`, `${cta}\n${joinUrl}`, sign,
      `${footer}\n${stop.label}: ${stopUrl}`].join('\n\n'),
    html: card({ emblem: '🎉', title, lead, paras: [body], box, perks: perksOf(t, true), perksTitle: t('What Club Legend gives'), cta,
      button: { label: t('Become a Club Legend'), href: joinUrl }, button2: { label: t('Open CM 01/02'), href: site }, sign, footer, stop, preheader: body }),
  };
}

// surely: the cloud saves are deleted on keepUntil (the draw's two weeks); else (an award under the original rules of its
// draw, draw.mjs originalTerms) they are kept until keepUntil and may go after it.
// own: the level the account has apart from the prize when it keeps Cloud Saves. 'squad': it goes back to Squad Player,
// the cloud saves stay with it, only early access ends (Become a Club Legend keeps it). 'legend': a Club Legend already
// (a gift, or one who joined after winning): early access and cloud saves stay, and nothing asks it to become one.
export function reminderMail(t, { until, keepUntil, surely = true, own = null, email, joinUrl, site }) {
  const title = t('Your month of Club Legend ends on {date}', { date: until });
  const body = t('Your month of Club Legend, won in the draw, ends on {date}.', { date: until });
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because you joined the monthly draw on {site}.', { site });
  if (own === 'legend') {
    const box = { title: t('After {date}', { date: until }), text: t('You stay a Club Legend: your early access and cloud saves stay.'),
      sub: t('Thank you for being a Club Legend.') };
    return {
      subject: title,
      text: [body, `${box.title}: ${box.text} ${box.sub}`, `${site}`, sign].join('\n\n'),
      html: card({ emblem: '⏳', title, paras: [body], box, button: { label: t('Open CM 01/02'), href: site }, sign, footer, preheader: body }),
    };
  }
  const box = own === 'squad'
    ? { title: t('After {date}', { date: until }),
      text: t('You go back to your {level} level, and your cloud saves stay with it.', { level: 'Squad Player' }),
      sub: t('Early access to new seasons, databases and features ends with the prize.') }
    : { title: t('After {date}', { date: until }),
      text: surely ? t('Your cloud saves stay in the cloud until {date}; then they are deleted for good.', { date: keepUntil })
        : t('Your cloud saves stay in the cloud until {date}; after that they may be deleted for good.', { date: keepUntil }),
      sub: t('The saves in your browsers stay, and the Scout shows the first 3 players again.') };
  const keep = own === 'squad'
    ? t('To keep early access, become a Club Legend on Buy Me a Coffee with this account\'s email, {email}: your level turns on by itself.', { email })
    : t('To keep it all, become a Club Legend on Buy Me a Coffee with this account\'s email, {email}: your level turns on by itself, and your cloud saves stay.', { email });
  return {
    subject: title,
    text: [body, `${box.title}: ${box.text} ${box.sub}`, `${t('What Club Legend gives')}:\n${perksText(t)}`, `${keep}\n${joinUrl}`, sign].join('\n\n'),
    html: card({ emblem: '⏳', title, paras: [body], box, perks: perksOf(t, true), perksTitle: t('What Club Legend gives'), cta: keep,
      button: { label: t('Become a Club Legend'), href: joinUrl }, sign, footer, preheader: body }),
  };
}

// When Cloud Saves end (cloudend.mjs; the terms): the goodbye to an account whose membership ended. Sorry to see the
// player go, an ask for a word on why (a reply reaches contact), then the files in the cloud by kind (saves, tactics, data
// sets, own background pictures; a kind with none is not named, so never "0 saves"), the day deletion can start, and how
// to download them before it: Account, signed in with the same Google account (cloud.mjs keptOf, read only); Saved
// games downloads only what that browser holds. Join again to keep them. tn: the language's counts.
export function cloudEndMail(t, tn, { email, saves = 0, tactics = 0, sets = 0, pictures = 0, on, site, contact, joinUrl }) {
  const title = t('We\'re sorry to see you go');
  const body = t('Your membership of CM 01/02 Web has ended. Thank you for supporting the site while it ran.');
  const ask = contact
    ? t('If something made you stop, we would really like to know: just reply to this email, or write to {contact}. We read every message.', { contact })
    : t('If something made you stop, we would really like to know: just reply to this email. We read every message.');
  const files = [
    saves ? tn(saves, { one: '{n} save', other: '{n} saves' }) : '',
    tactics ? tn(tactics, { one: '{n} tactic', other: '{n} tactics' }) : '',
    sets ? tn(sets, { one: '{n} data set', other: '{n} data sets' }) : '',
    pictures ? tn(pictures, { one: '{n} background picture', other: '{n} background pictures' }) : '',
  ].filter(Boolean).join(' · ');
  const box = { title: t('Your files in the cloud'), text: files,
    sub: t('Deletion can start on {date}: download them before {date}.', { date: on }) };
  const steps = [
    t('To download them before {date}: open {site} and sign in with the same Google account, then open Account and press Download beside each file, or Download all.', { date: on, site }),
    t('Saved games downloads only what is in that browser: files that are only in the cloud download from Account. The saves in your browsers stay.'),
    ...(pictures ? [t('Your own background pictures do not download from Account: keep your own copies of them.')] : []),
  ];
  const back = t('Changed your mind? Join again on Buy Me a Coffee with this account\'s email, {email}, before {date}: Cloud Saves turn on by themselves, and your cloud saves stay.', { email, date: on });
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because your membership on {site} ended.', { site });
  return {
    subject: t('Sorry to see you go: download your cloud files before {date}', { date: on }),
    text: [title, body, ask, `${box.title}: ${box.text}. ${box.sub}`, ...steps, `${back}\n${joinUrl}`, sign].join('\n\n'),
    html: card({ emblem: '👋', title, paras: [body, ask], box, after: steps, cta: back, button: { label: t('Join again'), href: joinUrl },
      button2: { label: t('Open CM 01/02'), href: site }, sign, footer, preheader: body }),
  };
}

// The thank-you to a new member (cloud.mjs onMemberStarts, from Buy Me a Coffee): what their level gives, and that it
// turns on by itself on the Google account with the same email. level: 'supporter' | 'squad' | 'legend'.
export function welcomeMail(t, { email, level, site, contact }) {
  const title = level === 'legend' ? t('Thank you for becoming a Club Legend')
    : level === 'squad' ? t('Thank you for becoming a Squad Player') : t('Thank you for your support');
  const lead = t('Thank you for supporting CM 01/02 Web!');
  const on = level === 'supporter'
    ? t('Your support keeps the site running and growing. The Supporter level adds nothing to the game; Squad Player and Club Legend add Cloud Saves and the full Scout.')
    : t('Your level is on for {email}: it turns on by itself on the account that signs in to the site with this Google email.', { email });
  const other = t('Joined with an email other than your Google account? Reply to this email and we link it.');
  const perks = level === 'legend' ? perksOf(t, true) : level === 'squad' ? perksOf(t, true).slice(1) : [];
  const ask = contact ? t('Questions or ideas? Just reply to this email, or write to {contact}.', { contact }) : t('Questions or ideas? Just reply to this email.');
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because you became a member of {site}.', { site });
  return {
    subject: title,
    text: [lead, on, ...(perks.length ? [`${t('What your level gives')}:\n${perks.map((k) => `- ${k.title}: ${k.text}`).join('\n')}`] : []),
      ...(level === 'supporter' ? [] : [other]), ask, site, sign].join('\n\n'),
    html: card({ emblem: level === 'legend' ? '🏆' : level === 'squad' ? '⚽' : '☕', title, lead, paras: [on], perks, perksTitle: perks.length ? t('What your level gives') : '',
      cta: level === 'supporter' ? '' : other, button: { label: t('Open CM 01/02'), href: site }, note: ask, sign, footer, preheader: lead }),
  };
}

// The welcome on the first sign-in (cloud.mjs onAccountCreated): the account is ready, the game is free, the monthly
// draw, and what Membership adds, with where to join.
export function signupMail(t, { name, email, site, joinUrl, contact }) {
  const first = String(name ?? '').trim().split(/\s+/)[0];
  const title = first ? t('Welcome to CM 01/02 Web, {name}!', { name: first }) : t('Welcome to CM 01/02 Web!');
  const lead = t('Your account is ready.');
  const free = t('The game is free: it runs in your browser, with no download, and your saves stay in the browser you play in.');
  const draw = t('Signed in, you can join the monthly draw: each month one player wins a month of Club Legend.');
  const levels = t('Squad Player gives Cloud Saves and the full Scout; Club Legend adds early access to new seasons and features.');
  const join = t('Membership is on Buy Me a Coffee: join with this account\'s email, {email}, and it turns on by itself.', { email });
  const ask = contact ? t('Questions or ideas? Just reply to this email, or write to {contact}.', { contact }) : t('Questions or ideas? Just reply to this email.');
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because you signed in to {site} for the first time.', { site });
  return {
    subject: title,
    text: [title, lead, free, draw, `${t('What Membership adds')}:\n${perksText(t)}\n${levels}`, `${join}\n${joinUrl}`, ask, site, sign].join('\n\n'),
    html: card({ emblem: '⚽', title, lead, paras: [free, draw], perks: perksOf(t), perksTitle: t('What Membership adds'),
      cta: `${levels} ${join}`, button: { label: t('Open CM 01/02'), href: site }, button2: joinUrl ? { label: t('Become a member'), href: joinUrl } : null,
      note: ask, sign, footer, preheader: lead }),
  };
}

// Christmas 2026 (christmas.mjs): after the Christmas week as a Club Legend, to an account whose cloud saves came only
// through Christmas. The prize's warm words, never a goodbye: the saves stay until a day, download them, or keep them
// with a membership. until: the last day they stay.
export function christmasMail(t, { until, email, site, joinUrl }) {
  const title = t('Hope you enjoyed Christmas as a Club Legend');
  const body = t('Hope you enjoyed Christmas as a Club Legend. Your cloud saves stay until {date}: download them, or keep them with a membership.', { date: until });
  const how = t('Saved games and Account download them, one save at a time, as the .sav files the game reads. The saves in your browsers stay as they are.');
  const keep = t('To keep them in the cloud, become a member on Buy Me a Coffee with this account\'s email, {email}: Cloud Saves turn on by themselves, and your cloud saves stay.', { email });
  const sign = t('The CM 01/02 Web team'), footer = t('You get this email because you have cloud saves on {site}.', { site });
  return {
    subject: title,
    text: [body, how, `${keep}\n${joinUrl}`, site, sign].join('\n\n'),
    html: card({ emblem: '🎄', title, paras: [body, how], cta: keep, button: { label: t('Open CM 01/02'), href: site },
      button2: joinUrl && joinUrl !== site ? { label: t('Become a member'), href: joinUrl } : null, sign, footer, preheader: body }),
  };
}
