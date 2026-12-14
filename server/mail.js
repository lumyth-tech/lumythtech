// Sends account emails through Resend (resend.com). Set RESEND_API_KEY and MAIL_FROM in .env.
// Without a key nothing is sent: the link is written to the server log so the flow can be tested.
const KEY = process.env.RESEND_API_KEY || '';
const FROM = process.env.MAIL_FROM || 'Lumyth <noreply@lumyth.tech>';
export const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://lumyth.tech').replace(/\/+$/, '');
export const mailEnabled = () => !!KEY;

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function layout(title, body, cta, link, foot) {
  return `<!DOCTYPE html><html><body style="margin:0;background:#0b0912;font-family:Helvetica,Arial,sans-serif;color:#ece9f4">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0912;padding:40px 16px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:460px;background:#110e1a;border:1px solid #262036;border-radius:12px;padding:36px 32px">
<tr><td style="font-family:Georgia,serif;font-size:20px;letter-spacing:6px;color:#dccbff;padding-bottom:24px">LUMYTH</td></tr>
<tr><td style="font-size:20px;font-weight:bold;padding-bottom:10px">${esc(title)}</td></tr>
<tr><td style="font-size:14px;line-height:22px;color:#9b94ae;padding-bottom:26px">${body}</td></tr>
<tr><td><a href="${esc(link)}" style="display:inline-block;background:#ece9f4;color:#0b0912;text-decoration:none;font-weight:bold;font-size:14px;padding:12px 22px;border-radius:8px">${esc(cta)}</a></td></tr>
<tr><td style="font-size:12px;line-height:18px;color:#5f587a;padding-top:26px">${foot}<br><br>Or paste this link into your browser:<br><span style="color:#9b94ae;word-break:break-all">${esc(link)}</span></td></tr>
</table></td></tr></table></body></html>`;
}

async function send(to, subject, html, text) {
  if (!KEY) { console.log(`[mail disabled] to ${to}: ${subject}\n${text}`); return; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: FROM, to: [to], subject, html, text }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export function sendWelcome(to, link) {
  return send(to, 'Set your Lumyth password',
    layout('Welcome to Lumyth', 'You signed up with this email. Set a password to open your account. The link works for 24 hours.', 'Set password', link,
      'If you did not sign up, ignore this email and nothing happens.'),
    `Welcome to Lumyth. Set your password (link works for 24 hours):\n${link}\n\nIf you did not sign up, ignore this email.`);
}

export function sendReset(to, link) {
  return send(to, 'Reset your Lumyth password',
    layout('Reset your password', 'Someone asked to reset the password for this email. The link works for 1 hour and only once.', 'Choose a new password', link,
      'If it was not you, ignore this email: your password stays the same.'),
    `Reset your Lumyth password (link works for 1 hour, once):\n${link}\n\nIf it was not you, ignore this email.`);
}
