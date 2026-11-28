"use client";

import { HardHat, Mail, MapPin } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import s from "./SiteFooter.module.css";

const legalLinks = [
  { href: "/terms", label: "Пользовательское соглашение" },
  { href: "/platform-rules", label: "Правила платформы" },
  { href: "/publication-rules", label: "Правила публикации" },
  { href: "/privacy", label: "Конфиденциальность" },
];

const socialLinks = [
  { name: "Telegram", href: "https://t.me/strovaru", icon: "telegram" },
  {
    name: "Instagram",
    href: "https://www.instagram.com/strova.ru?dmpr=MzcxZ2F4NXZwbGFp&utm_source=qr",
    icon: "instagram",
  },
  { name: "ВКонтакте", href: "https://vk.ru/club242223516", icon: "vk" },
] as const;

function SocialIcon({ name }: { name: (typeof socialLinks)[number]["icon"] }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      {name === "telegram" ? (
        <path fill="currentColor" d="M21.3 3.2 2.7 10.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.1.8.8.8.5 0 .7-.2 1-.5l2.3-2.2 4.9 3.6c.9.5 1.5.2 1.7-.8l3.2-15c.3-1.2-.4-1.8-1.7-1.3ZM8.1 13.2l10.8-6.8c.5-.3.9-.1.6.2l-9 8.1-.4 4-2-5.5Z" />
      ) : name === "instagram" ? (
        <g stroke="currentColor" strokeWidth="1.8">
          <rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5" />
          <circle cx="12" cy="12" r="4.1" />
          <circle cx="17.6" cy="6.4" r="1" fill="currentColor" stroke="none" />
        </g>
      ) : (
        <path fill="currentColor" d="M12.9 19c-7 0-11-4.8-11.2-13h3.5c.1 6 2.7 8.5 4.8 9V6h3.3v5.1c2.1-.2 4.2-2.5 4.9-5.1h3.3c-.5 3.2-2.9 5.5-4.5 6.5 1.6.8 4.3 2.8 5.3 6.5h-3.7c-.8-2.5-2.7-4.4-5.3-4.6V19h-.4Z" />
      )}
    </svg>
  );
}

export default function SiteFooter() {
  const isHome = usePathname() === "/";

  return (
    <footer className={isHome ? s.footer : "border-t border-slate-200 bg-white px-4 py-6 text-xs text-slate-500 sm:py-8 sm:text-sm"}>
      {isHome ? (
        <div className={s.content}>
          <div className={s.company}>
            <div className={s.brand}>
              <HardHat size={30} strokeWidth={2} aria-hidden="true" />
              <span>Строва</span>
            </div>
            <p className={s.ownership}>Сайт принадлежит компании <span>ООО «Стройка.ру»</span></p>
            <p className={s.location}>
              <MapPin size={18} strokeWidth={1.8} aria-hidden="true" />
              Нижний Новгород
            </p>
          </div>

          <section className={s.contact} aria-labelledby="footer-about-title">
            <h2 id="footer-about-title" className={s.heading}>Про нас</h2>
            <a href="mailto:strova-help@mail.ru" className={s.link}>
              <Mail size={21} strokeWidth={1.8} aria-hidden="true" />
              <span>strova-help@mail.ru</span>
            </a>
          </section>

          <nav className={s.socials} aria-labelledby="footer-social-title">
            <h2 id="footer-social-title" className={s.heading}>Социальные сети</h2>
            <ul className={s.socialList}>
              {socialLinks.map(({ name, href, icon }) => (
                <li key={icon}>
                  <a href={href} target="_blank" rel="noopener noreferrer" className={s.link}>
                    <SocialIcon name={icon} />
                    <span>{name}</span>
                    <span className={s.srOnly}> — откроется в новой вкладке</span>
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      ) : null}

      <nav aria-label="Документы сайта" className={isHome ? s.legal : "mx-auto grid max-w-7xl grid-cols-2 gap-2 font-bold sm:flex sm:flex-wrap sm:items-center sm:justify-center sm:gap-x-5 sm:gap-y-3"}>
        {legalLinks.map(({ href, label }) => (
          <Link key={href} href={href} className={isHome ? s.legalLink : "rounded-xl px-2 py-2 text-center transition hover:bg-blue-50 hover:text-[#0057ff] sm:px-0 sm:py-0"}>
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
