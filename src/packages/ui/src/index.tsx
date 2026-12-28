import type { ReactNode } from 'react';

export interface AppShellProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
  children: ReactNode;
  navigation: Array<{ label: string; active?: boolean }>;
}

export function AppShell({ eyebrow, title, subtitle, children, navigation }: AppShellProps) {
  return (
    <div className="shiyu-shell">
      <aside className="shiyu-sidebar">
        <div className="shiyu-brand"><span className="shiyu-brand-mark">师</span><span>师遇</span></div>
        <p className="shiyu-sidebar-caption">{eyebrow}</p>
        <nav className="shiyu-nav">
          {navigation.map((item) => <button className={item.active ? 'is-active' : ''} key={item.label}>{item.label}</button>)}
        </nav>
        <div className="shiyu-sidebar-footer">V1 · 本地演示环境</div>
      </aside>
      <main className="shiyu-main">
        <header className="shiyu-header"><div><p className="shiyu-eyebrow">{eyebrow}</p><h1>{title}</h1>{subtitle && <p className="shiyu-subtitle">{subtitle}</p>}</div><div className="shiyu-header-dot"><span />服务正常</div></header>
        {children}
      </main>
    </div>
  );
}

export function StatCard({ label, value, hint, tone = 'primary' }: { label: string; value: string; hint: string; tone?: 'primary' | 'warm' | 'danger' }) {
  return <article className={`shiyu-stat shiyu-stat-${tone}`}><p>{label}</p><strong>{value}</strong><span>{hint}</span></article>;
}

export function StatusPill({ children, tone = 'success' }: { children: ReactNode; tone?: 'success' | 'warning' | 'danger' }) {
  return <span className={`shiyu-pill shiyu-pill-${tone}`}><i />{children}</span>;
}
