import { env } from 'cloudflare:workers';
import { config } from '~/config';
import { UserError } from './errors';
import { newId } from './secrets';

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const today = () => Math.floor(Date.now() / 86_400_000);

/**
 * Reserves a place under the daily limit before sending, in one statement, so
 * parallel requests can't pass it together.
 */
async function reserve(ws: string, kind: 'invitation' | 'dashboard', to: string): Promise<string> {
  const id = newId();
  const r = await env.DB.prepare(
    `INSERT INTO email_log (id, workspace_id, kind, recipient, day)
     SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM email_log WHERE workspace_id = ? AND day = ?) < ?`
  )
    .bind(id, ws, kind, to, today(), ws, today(), config.emailsPerDay)
    .run();
  if (!r.meta.changes) throw new UserError(`This workspace has sent ${config.emailsPerDay} emails today. Try again tomorrow.`, 429);
  return id;
}
const release = (id: string) => env.DB.prepare('DELETE FROM email_log WHERE id = ?').bind(id).run();

const problems: Record<string, string> = {
  not_published: 'Email works after this project is published.',
  paused: 'Email is paused for this project.',
  unsubscribed: 'This person unsubscribed from email.',
  suppressed: 'This address can’t receive email. Try another one.',
  recipient_limit_reached: 'This address got too many emails today.',
  daily_limit_reached: 'The project reached its daily email limit.',
  team_daily_limit_reached: 'The team reached its daily email limit.',
  invalid_message: 'This address isn’t valid.'
};

export async function sendMail(ws: string, kind: 'invitation' | 'dashboard', mail: { to: string; subject: string; html: string; text: string }) {
  const slot = await reserve(ws, kind, mail.to);
  const { error } = await env.EMAIL.send(mail);
  if (!error) return { sent: true as const, problem: null };
  await release(slot);
  console.warn(`[email] ${kind}: ${error.code} ${error.message}`);
  return { sent: false as const, problem: problems[error.code] ?? 'The email could not be sent. Try again later.' };
}

/** One quiet layout for every email: ink on white, one cobalt link. */
function layout(o: { preview: string; title: string; body: string; button: { label: string; url: string }; foot: string }) {
  const font = "font-family:'Fira Sans','Segoe UI',Helvetica,Arial,sans-serif";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(o.title)}</title></head>
<body style="margin:0;background:#ffffff;color:#14171c;${font}">
<div style="display:none;max-height:0;overflow:hidden">${esc(o.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;text-align:left">
<tr><td style="border-top:3px solid #14171c;padding:14px 0 28px;font-size:14px;font-weight:600">Plotline</td></tr>
<tr><td style="font-size:26px;line-height:32px;font-weight:600;padding-bottom:12px">${esc(o.title)}</td></tr>
<tr><td style="font-size:16px;line-height:25px;padding-bottom:24px">${o.body}</td></tr>
<tr><td style="padding-bottom:32px"><a href="${esc(o.button.url)}" style="display:inline-block;background:#1f3fd6;color:#ffffff;text-decoration:none;font-size:16px;font-weight:600;padding:12px 20px;border-radius:3px">${esc(o.button.label)}</a></td></tr>
<tr><td style="border-top:1px solid #d9dce1;padding-top:14px;font-size:13px;line-height:20px;color:#5b616c">${o.foot}</td></tr>
</table></td></tr></table></body></html>`;
}

const roleText = {
  owner: 'As an owner, you can manage people, settings, data, and dashboards.',
  editor: 'As an editor, you can add data, define metrics, build dashboards, and pin notes.',
  viewer: 'As a viewer, you can look at every dashboard, filter it, and export it.'
};

export function invitationMail(o: { to: string; from: string; workspace: string; role: keyof typeof roleText; url: string; until: string }) {
  const title = `Join ${o.workspace} on Plotline`;
  return {
    to: o.to,
    subject: `${o.from} invited you to ${o.workspace}`.replace(/[\r\n]+/g, ' '),
    html: layout({
      preview: `Accept by ${o.until}.`,
      title,
      body: `${esc(o.from)} invited you to look at the numbers together. ${roleText[o.role]}`,
      button: { label: 'Accept the invitation', url: o.url },
      foot: `This link works once and expires on ${esc(o.until)}. Sign in with ${esc(o.to)} to use it. If you weren’t expecting this, you can ignore it.`
    }),
    text: `${title}\n\n${o.from} invited you to look at the numbers together. ${roleText[o.role]}\n\nAccept the invitation: ${o.url}\n\nThis link works once and expires on ${o.until}. Sign in with ${o.to} to use it.`
  };
}

export function dashboardMail(o: { to: string; from: string; workspace: string; dashboard: string; dates: string; picture: string; url: string; open: string }) {
  return {
    to: o.to,
    subject: `${o.dashboard}, ${o.dates}`.replace(/[\r\n]+/g, ' '),
    html: layout({
      preview: `${o.from} sent you a dashboard from ${o.workspace}.`,
      title: o.dashboard,
      body: `${esc(o.from)} sent you this dashboard from ${esc(o.workspace)}. It covers ${esc(o.dates)}.<br><br><a href="${esc(o.url)}"><img src="${esc(o.picture)}" width="600" alt="${esc(`Charts from ${o.dashboard}, ${o.dates}`)}" style="display:block;width:100%;height:auto;border:1px solid #d9dce1"></a>`,
      button: { label: 'Open the dashboard', url: o.url },
      foot: `${esc(o.open)} ${esc(o.from)} sent this by hand. Plotline has no scheduled emails.`
    }),
    text: `${o.dashboard}\n\n${o.from} sent you this dashboard from ${o.workspace}. It covers ${o.dates}.\n\nOpen the dashboard: ${o.url}\n\n${o.open} ${o.from} sent this by hand. Plotline has no scheduled emails.`
  };
}
