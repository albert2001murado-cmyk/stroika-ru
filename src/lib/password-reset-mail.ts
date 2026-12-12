import { readFile } from "node:fs/promises";
import { join } from "node:path";
import nodemailer from "nodemailer";
import { BRAND_NAME, SITE_URL } from "./brand";
import { SecurityError } from "./account-security-session";

const mailbox = "strova-help@mail.ru";
export const resetMinutes = 30;

export function resetMailPassword() {
  const supportPassword = process.env.SMTP_USER?.trim().toLowerCase() === mailbox ? process.env.SMTP_PASS : "";
  const password = process.env.STROVA_RESET_MAIL_PASSWORD || supportPassword;
  if (!password) throw new SecurityError("Восстановление по почте временно недоступно. Попробуйте позже.", "security/mail-unavailable", 503);
  return password;
}

export async function sendResetMail(address: string, token: string, app: boolean) {
  const url = SITE_URL + "/reset-password#token=" + token + (app ? "&source=app" : "");
  const href = url.replaceAll("&", "&amp;");
  const logo = await readFile(join(process.cwd(), "public", "strova-mail.png"));
  const transport = nodemailer.createTransport({
    host: "smtp.mail.ru", port: 465, secure: true,
    auth: { user: mailbox, pass: resetMailPassword() },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 15000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  const result = await transport.sendMail({
    from: { name: BRAND_NAME, address: mailbox }, to: { name: "", address },
    envelope: { from: mailbox, to: [address] },
    subject: "Восстановление пароля в Строве",
    text: `Строва\n\nЧтобы задать новый пароль для сайта и приложения, перейдите по ссылке в течение ${resetMinutes} минут.\n\n${url}\n\nСсылка действует один раз. Не пересылайте её. Если вы не просили сменить пароль, просто проигнорируйте письмо. Ваш пароль останется прежним.\n\nКоманда Стровы • ${mailbox}`,
    attachments: [{ filename: "strova.png", contentType: "image/png", content: logo,
      cid: "helmet@strovaru.ru", contentDisposition: "inline" }],
    html: `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0;background:#f3f6fc;font-family:Arial,sans-serif;color:#101b32">
<div style="display:none;max-height:0;overflow:hidden">Ссылка для смены пароля действует ${resetMinutes} минут.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:528px;text-align:left;background:white;border-radius:22px">
<tr><td bgcolor="#0057ff" style="border-radius:22px 22px 0 0;padding:20px 26px;color:white;font-size:26px;font-weight:bold">
<img src="cid:helmet@strovaru.ru" width="42" height="42" alt="" style="border-radius:12px;vertical-align:middle;background:white">&nbsp; Строва</td></tr>
<tr><td style="padding:30px 26px;font-size:16px;line-height:24px">
<h1 style="font-size:25px;line-height:31px;margin:0 0 14px">Смена пароля</h1>
<p style="margin:0 0 22px">Мы получили запрос на восстановление доступа. Задайте новый пароль, чтобы войти на сайт и в приложение Стровы.</p>
<a href="${href}" style="display:inline-block;background:#0057ff;border-radius:14px;padding:14px 22px;color:white;text-decoration:none;font-weight:bold">Задать новый пароль</a>
<p style="margin:18px 0 24px;font-size:14px;line-height:21px;color:#51617b">Ссылка действует один раз в течение ${resetMinutes} минут. Никому её не пересылайте.</p>
<p style="margin:0;padding:20px 0 0;border-top:1px solid #e4ebf6;font-size:14px;line-height:21px;color:#51617b">Если вы не просили сменить пароль, просто проигнорируйте письмо. Ваш пароль останется прежним.</p>
<p style="margin:14px 0 0;font-size:13px;color:#51617b">Если кнопка не работает, скопируйте ссылку в браузер</p>
<div style="word-break:break-all;overflow-wrap:anywhere;line-height:18px"><a style="color:#0057ff;font-size:12px" href="${href}">${href}</a></div>
</td></tr></table>
<p style="font-size:13px;color:#586b88">Команда Стровы &nbsp;·&nbsp; <a href="mailto:${mailbox}" style="color:#395276">${mailbox}</a></p>
</td></tr></table></body></html>`,
  });
  if (!result.accepted.length) throw new Error("mail/rejected");
}
