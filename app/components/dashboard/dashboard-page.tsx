import "server-only";

import { Suspense, type ReactNode } from "react";
import { requireUser } from "../../lib/auth/authorization.server";
import { ButtonLink, IconTile, type IconName } from "../ui";

type Action = { href: string; label: string };

export type DashboardUser = Awaited<ReturnType<typeof requireUser>>;
type ContentProps = { render: (user: DashboardUser) => ReactNode };

export function DashboardLoadingStatus({ children = "Loading page…" }: { children?: string }) {
  return <p className="dash-page-loading" role="status">{children}</p>;
}

async function AuthenticatedDashboardContent({ render }: ContentProps) {
  const user = await requireUser("/dashboard");
  return render(user);
}

export function DashboardContent({ render }: ContentProps) {
  return (
    <Suspense fallback={<DashboardLoadingStatus />}>
      <AuthenticatedDashboardContent render={render} />
    </Suspense>
  );
}

export function DashboardHeading({ title, description }: { title: string; description?: string }) {
  return (
    <header className="dash-page-heading">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </header>
  );
}

export function DashboardEmptyState({ icon, title, children, action, heading: Heading = "h2" }: {
  icon: IconName;
  title: string;
  children: ReactNode;
  action?: Action;
  heading?: "h2" | "h3";
}) {
  return (
    <div className="dash-empty">
      <IconTile icon={icon} />
      <Heading>{title}</Heading>
      <p>{children}</p>
      {action && <ButtonLink href={action.href}>{action.label}</ButtonLink>}
    </div>
  );
}

export function DashboardEmptyPage({ section, description, title, children, action, panelTitle, plain = false }: {
  section: { label: string; icon: IconName };
  description: string;
  title: string;
  children: ReactNode;
  action: Action;
  panelTitle?: string;
  plain?: boolean;
}) {
  return (
    <>
      <DashboardHeading title={section.label} description={description} />
      <DashboardContent render={() => (
        <section className={plain ? "dash-plain-state" : "surface"}>
          {panelTitle && <h2 className="dash-record-heading">{panelTitle}</h2>}
          <DashboardEmptyState icon={section.icon} title={title} action={action} heading={panelTitle ? "h3" : "h2"}>{children}</DashboardEmptyState>
        </section>
      )} />
    </>
  );
}
