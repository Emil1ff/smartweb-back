import 'dotenv/config';
import { createTransport } from 'nodemailer';

const flags = new Set(process.argv.slice(2).filter((item) => item.startsWith('--')));
const sendArgument = process.argv.slice(2).find((item) => item.startsWith('--send-to='));
const checkAll = !flags.has('--google') && !flags.has('--smtp');
let failed = false;

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is empty.`);
  return value;
}

async function checkGoogle() {
  console.log('\n[Google OAuth]');
  try {
    if (process.env.GOOGLE_OAUTH_ENABLED !== 'true')
      throw new Error('GOOGLE_OAUTH_ENABLED must be true.');
    const clientId = required('GOOGLE_CLIENT_ID');
    required('GOOGLE_CLIENT_SECRET');
    const callback = new URL(required('GOOGLE_CALLBACK_URL'));
    const frontend = new URL(required('APP_FRONTEND_URL'));
    if (!callback.pathname.endsWith('/auth/google/callback'))
      throw new Error('GOOGLE_CALLBACK_URL has an invalid callback path.');
    if (callback.protocol !== 'https:' && callback.hostname !== 'localhost')
      throw new Error('Google requires HTTPS outside localhost.');
    const discovery = await fetch('https://accounts.google.com/.well-known/openid-configuration');
    if (!discovery.ok) throw new Error(`Google discovery returned HTTP ${discovery.status}.`);
    console.log('status: configuration is complete and Google is reachable');
    console.log(`client: ...${clientId.slice(-12)}`);
    console.log(`authorized redirect URI must exactly equal: ${callback.href}`);
    console.log(`frontend return URL: ${frontend.href}`);
  } catch (error) {
    failed = true;
    console.error(`failed: ${error.message}`);
  }
}

async function checkSmtp() {
  console.log('\n[SMTP]');
  try {
    const enabled = process.env.SMTP_ENABLED === 'true' || Boolean(process.env.SMTP_HOST?.trim());
    if (!enabled) throw new Error('SMTP_ENABLED must be true.');
    const host = required('SMTP_HOST');
    const port = Number(process.env.SMTP_PORT ?? 587);
    const secure = process.env.SMTP_SECURE === 'true';
    const user = required('SMTP_USER');
    const pass = required('SMTP_PASSWORD');
    const from = required('SMTP_FROM');
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('SMTP_PORT is invalid.');
    const transporter = createTransport({
      host,
      port,
      secure,
      requireTLS: process.env.SMTP_REQUIRE_TLS === 'true',
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    await transporter.verify();
    console.log(`status: connection and authentication verified (${host}:${port})`);
    if (sendArgument) {
      const to = sendArgument.slice('--send-to='.length).trim();
      if (!to) throw new Error('--send-to requires an email address.');
      const info = await transporter.sendMail({
        from,
        to,
        subject: 'SmartWeb SMTP test',
        text: `SmartWeb SMTP delivery is working. Sent at ${new Date().toISOString()}.`,
      });
      console.log(`test message accepted: ${info.messageId}`);
    }
    transporter.close();
  } catch (error) {
    failed = true;
    console.error(`failed: ${error.message}`);
  }
}

if (checkAll || flags.has('--google')) await checkGoogle();
if (checkAll || flags.has('--smtp')) await checkSmtp();
if (failed) process.exitCode = 1;
