// The site's emails (drawmail.js): what each one says, in English (the tables carry the rest).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signupMail, welcomeMail, cloudEndMail, winnerMail, reminderMail, resultsMail } from '../drawmail.js';

const t = (en, v) => en.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m));
const tn = (n, f, v = {}) => t(n === 1 ? f.one : f.other, { ...v, n });
const site = 'https://cm0102.app', joinUrl = 'https://buymeacoffee.com/x/membership', contact = 'hello@cm0102.app';

test('the welcome on a first sign-in: the name, free play, the draw, what Membership adds and where to join', () => {
  const m = signupMail(t, { name: 'Mike Penzin', email: 'mike@example.com', site, joinUrl, contact });
  assert.equal(m.subject, 'Welcome to CM 01/02 Web, Mike!');
  for (const s of ['The game is free', 'monthly draw', 'Cloud Saves', 'The full Scout', 'Early access', 'mike@example.com', joinUrl, contact]) {
    assert.ok(m.text.includes(s), `the text: ${s}`);
    assert.ok(m.html.includes(s.replace(/&/g, '&amp;')), `the HTML: ${s}`);
  }
  assert.equal(signupMail(t, { name: '', email: 'x@example.com', site, joinUrl }).subject, 'Welcome to CM 01/02 Web!');
  // Two buttons side by side: the game, and Membership.
  assert.match(m.html, /<a href="https:\/\/cm0102\.app"[^>]*>Open CM 01\/02<\/a><\/td><td[^>]*><\/td><td[^>]*>\s*<a href="https:\/\/buymeacoffee\.com\/x\/membership"[^>]*>Become a member<\/a>/);
});

test('the thank-you to a new member: by level; a Supporter is thanked with no perks', () => {
  const legend = welcomeMail(t, { email: 'm@example.com', level: 'legend', site, contact });
  assert.equal(legend.subject, 'Thank you for becoming a Club Legend');
  assert.match(legend.html, /Early access/);
  const squad = welcomeMail(t, { email: 'm@example.com', level: 'squad', site, contact });
  assert.equal(squad.subject, 'Thank you for becoming a Squad Player');
  assert.doesNotMatch(squad.html, /Early access/, 'Squad Player: Cloud Saves and the Scout, not early access');
  assert.match(squad.html, /Cloud Saves/);
  const supporter = welcomeMail(t, { email: 'm@example.com', level: 'supporter', site });
  assert.equal(supporter.subject, 'Thank you for your support');
  assert.doesNotMatch(supporter.html, /What your level gives/);
});

test('the Scout steps: in the squad and legend welcome and the winner\'s email, not the supporter\'s or the sign-up one', () => {
  const steps = 'Saved games → ⋯ next to your save → Edit in Squad Hub → Scout.';
  for (const level of ['squad', 'legend']) {
    const m = welcomeMail(t, { email: 'm@example.com', level, site, contact });
    assert.ok(m.text.includes(steps), `${level} text`);
    assert.ok(m.html.includes(steps), `${level} HTML`);
  }
  const win = winnerMail(t, { name: 'A', month: 'November 2026', from: '1 December 2026', until: '31 December 2026', site });
  assert.ok(win.text.includes(steps) && win.html.includes(steps), 'winner');
  const sup = welcomeMail(t, { email: 'm@example.com', level: 'supporter', site });
  assert.ok(!sup.text.includes('Edit in Squad Hub') && !sup.html.includes('Edit in Squad Hub'), 'supporter');
  const su = signupMail(t, { name: 'A', email: 'a@example.com', site, joinUrl, contact });
  assert.ok(!su.text.includes('Edit in Squad Hub'), 'sign-up');
});

test('the Scout steps: the draw news (non-winners, not members) has none; the reminder has them in text and HTML alike', () => {
  const r = resultsMail(t, { name: 'A', winner: 'B', month: 'November 2026', next: '1 January 2027', email: 'a@example.com', joinUrl, site, stopUrl: 'https://cm0102.app/stop' });
  assert.ok(!r.text.includes('Edit in Squad Hub') && !r.html.includes('Edit in Squad Hub'), 'results mail');
  const m = reminderMail(t, { until: '31 December 2026', keepUntil: '14 January 2027', email: 'a@example.com', joinUrl, site });
  assert.ok(m.text.includes('Edit in Squad Hub') && m.html.includes('Edit in Squad Hub'), 'reminder: both parts');
});

test('every email: HTML and text, the site\'s name, no placeholder left', () => {
  const all = [
    signupMail(t, { name: 'A B', email: 'a@example.com', site, joinUrl, contact }),
    welcomeMail(t, { email: 'a@example.com', level: 'legend', site, contact }),
    cloudEndMail(t, tn, { email: 'a@example.com', saves: 2, on: '12 January 2027', site, contact, joinUrl }),
    winnerMail(t, { name: 'A', month: 'November 2026', from: '1 December 2026', until: '31 December 2026', site }),
    reminderMail(t, { until: '31 December 2026', keepUntil: '14 January 2027', email: 'a@example.com', joinUrl, site }),
  ];
  for (const m of all) {
    assert.ok(m.subject && m.text && m.html.startsWith('<!doctype html>'), m.subject);
    assert.doesNotMatch(`${m.subject}${m.text}${m.html}`, /\{[a-z]+\}/i, `${m.subject}: a placeholder left`);
    assert.match(m.html, /CM 01\/02 <span/);
  }
});

// The cloud-expiry email: how to export, the day as "before <date>" (deletion can start that day), and every kind of
// file named: an account with only tactics or data sets is never told "0 saves".
test('the goodbye when Cloud Saves end: the export steps, before the day, and the files named by kind', () => {
  const m = cloudEndMail(t, tn, { email: 'a@example.com', saves: 2, tactics: 1, sets: 3, on: '12 January 2027', site, contact, joinUrl });
  for (const s of ['2 saves', '1 tactic', '3 data sets', 'same Google account', 'Account', 'Download all', 'before 12 January 2027',
    'can start on 12 January 2027', 'Saved games downloads only what is in that browser']) {
    assert.ok(m.text.includes(s), `the text: ${s}`);
    assert.ok(m.html.includes(s), `the HTML: ${s}`);
  }
  assert.match(m.subject, /before 12 January 2027/);
  const only = cloudEndMail(t, tn, { email: 'a@example.com', saves: 0, tactics: 4, sets: 1, on: '12 January 2027', site, contact, joinUrl });
  assert.doesNotMatch(`${only.subject}${only.text}${only.html}`, /\b0 saves?\b/, 'no "0 saves"');
  for (const s of ['4 tactics', '1 data set']) assert.ok(only.text.includes(s) && only.html.includes(s), s);
  assert.doesNotMatch(only.text, /\bsaves? in the cloud\b/, 'no save named');
  const pics = cloudEndMail(t, tn, { email: 'a@example.com', saves: 0, pictures: 2, on: '12 January 2027', site, contact, joinUrl });
  assert.ok(pics.text.includes('2 background pictures') && !/\b0 \w/.test(pics.text), 'pictures alone: named, no zero');
});
