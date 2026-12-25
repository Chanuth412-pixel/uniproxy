import Image from "next/image";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

const icons = {
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  chevron: <path d="m6 9 6 6 6-6" />,
  home: <><path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M9 21v-7h6v7" /></>,
  server: <><rect x="3" y="3" width="18" height="7" rx="2" /><rect x="3" y="14" width="18" height="7" rx="2" /><path d="M7 6.5h.01M7 17.5h.01" /></>,
  network: <><rect x="9" y="2.5" width="6" height="6" rx="1" /><rect x="2.5" y="15.5" width="6" height="6" rx="1" /><rect x="15.5" y="15.5" width="6" height="6" rx="1" /><path d="M12 8.5v3m-6.5 4v-4h13v4" /></>,
  wifi: <><path d="M3 8a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0m-9 4a5 5 0 0 1 6 0m-3 4h.01" /></>,
  shield: <><path d="M12 22c5-2 8-5.5 8-10V5l-8-3-8 3v7c0 4.5 3 8 8 10Z" /><path d="m9 12 2 2 4-4" /></>,
  mobile: <><rect x="6" y="2.5" width="12" height="19" rx="2" /><path d="M12 17.5h.01" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" /></>,
  bolt: <path d="m13 2-9 12h7l-1 8 10-12h-7z" />,
  check: <path d="m5 12 4 4L19 6" />,
  checkCircle: <><circle cx="12" cy="12" r="9.5" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>,
  moon: <path d="M20.5 14A8.7 8.7 0 0 1 10 3.5 8.8 8.8 0 1 0 20.5 14Z" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  close: <path d="m6 6 12 12M6 18 18 6" />,
  eye: <><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" /></>,
  eyeOff: <><path d="m3 3 18 18M10 6.2a10 10 0 0 1 2-.2c6.4 0 10 6 10 6a15 15 0 0 1-2.8 3.1M6.1 7.9A16 16 0 0 0 2 12s3.6 6 10 6a10 10 0 0 0 4-.8" /><path d="M9.9 10.7a2.5 2.5 0 0 0 3.4 3.4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  message: <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 9 9 0 0 1-3.5-.7L4 21l1.4-4.3A8.5 8.5 0 1 1 21 11.5Z" />,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  chart: <path d="M4 4v16h16M8 15l4-4 3 2 5-6" />,
  cart: <><path d="M2 4h3l2.5 11h11L22 7H6" /><circle cx="9" cy="20" r="1" /><circle cx="18" cy="20" r="1" /></>,
  pin: <><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
  search: <><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 5 5" /></>,
  activity: <path d="M2 12h5l3-7 4 14 3-7h5" />,
  code: <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18" />,
  layers: <><path d="m12 3 10 5-10 5L2 8zm-10 9 10 5 10-5m-20 4 10 5 10-5" /></>,
  database: <><ellipse cx="12" cy="5.5" rx="8" ry="3" /><path d="M4 5.5v13c0 1.7 3.6 3 8 3s8-1.3 8-3v-13M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" /></>,
  dashboard: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  receipt: <><path d="M5 3l2 1.5L9.5 3 12 4.5 14.5 3 17 4.5 19 3v18l-2-1.5-2.5 1.5-2.5-1.5-2.5 1.5L7 19.5 5 21V3Z" /><path d="M9 9h6m-6 4h6m-6 4h3" /></>,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18m-14 5h3" /></>,
  user: <><circle cx="12" cy="7.5" r="3.5" /><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2" /></>,
  logout: <><path d="M11 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h11m-4-4 4 4-4 4" /></>,
  book: <><path d="M12 6a6 6 0 0 0-4-2H3v15h5a6 6 0 0 1 4 2 6 6 0 0 1 4-2h5V4h-5a6 6 0 0 0-4 2v15" /></>,
};

export type IconName = keyof typeof icons;

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {icons[name]}
    </svg>
  );
}

export function Brand({ masked = false }: { masked?: boolean }) {
  return (
    <Link href="/" className="brand" aria-label="UniProxy home">
      {masked ? <span className="brand-mark" aria-hidden="true" /> : <Image src="/branding/logo.png" width={38} height={38} alt="" unoptimized />}
      <span>Uni<span>Proxy</span></span>
    </Link>
  );
}

export function PageLink({ href, ...props }: ComponentProps<"a"> & { href: string }) {
  if (href.startsWith("/") && !href.includes("#")) return <Link href={href} {...props} />;
  return <a href={href} {...props} />;
}

export function ButtonLink({ href, children, variant = "primary", arrow = false }: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "text";
  arrow?: boolean;
}) {
  return (
    <PageLink href={href} className={`button button--${variant}`}>
      {children}{arrow && <Icon name="arrow" className="button-arrow" />}
    </PageLink>
  );
}

export function IconTile({ icon }: { icon: IconName }) {
  return <span className="icon-tile"><Icon name={icon} /></span>;
}

export function SectionHeading({ label, title, children, align = "center" }: {
  label: string;
  title: string;
  children?: ReactNode;
  align?: "center" | "start";
}) {
  return (
    <div className="section-heading" data-align={align}>
      <span className="eyebrow">{label}</span>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </div>
  );
}

export function CheckList({ items }: { items: readonly string[] }) {
  return <ul className="check-list">{items.map((item) => <li key={item}><Icon name="checkCircle" />{item}</li>)}</ul>;
}
