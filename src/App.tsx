import { useState } from 'react'

type Page = 'Home' | 'Transactions' | 'Budgets' | 'Settings'

const pages: { name: Page; icon: string }[] = [
  { name: 'Home', icon: '⌂' },
  { name: 'Transactions', icon: '↕' },
  { name: 'Budgets', icon: '▤' },
  { name: 'Settings', icon: '⚙' },
]

function App() {
  const [activePage, setActivePage] = useState<Page>('Home')

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Main navigation">
        <a className="brand" href="#home" onClick={() => setActivePage('Home')}>
          <span className="brand-mark">b.</span>
          <span>budget<span className="brand-light">wise</span></span>
        </a>
        <div className="workspace-label">YOUR MONEY</div>
        <nav className="side-nav">
          {pages.map((page) => (
            <button key={page.name} className={`nav-item ${activePage === page.name ? 'active' : ''}`} onClick={() => setActivePage(page.name)} aria-current={activePage === page.name ? 'page' : undefined}>
              <span className="nav-icon" aria-hidden="true">{page.icon}</span>{page.name}
              {page.name === 'Transactions' && <span className="nav-count">0</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-footer"><span className="privacy-dot" />Your data stays on this device</div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="mobile-brand"><span className="brand-mark">b.</span><span>budget<span className="brand-light">wise</span></span></div>
          <div className="topbar-spacer" />
          <span className="offline-pill"><span className="privacy-dot" /> Offline ready</span>
          <button className="profile-button" aria-label="Open settings" onClick={() => setActivePage('Settings')}>K</button>
        </header>
        <div className="content-wrap">
          <div className="page-heading">
            <div><div className="eyebrow">YOUR FINANCES, IN FOCUS</div><h1>{activePage}</h1></div>
            {activePage === 'Home' && <button className="primary-button" onClick={() => setActivePage('Transactions')}><span aria-hidden="true">＋</span> Add transaction</button>}
          </div>

          {activePage === 'Home' ? <HomePage onOpenBudgets={() => setActivePage('Budgets')} /> : <EmptyPage page={activePage} />}
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Main navigation">
        {pages.map((page) => (
          <button key={page.name} className={`bottom-nav-item ${activePage === page.name ? 'active' : ''}`} onClick={() => setActivePage(page.name)} aria-current={activePage === page.name ? 'page' : undefined}>
            <span aria-hidden="true">{page.icon}</span><small>{page.name}</small>
          </button>
        ))}
      </nav>
    </div>
  )
}

function HomePage({ onOpenBudgets }: { onOpenBudgets: () => void }) {
  return (
    <>
      <section className="welcome-row"><div><h2>Good morning, Kaluba <span aria-hidden="true">✳</span></h2><p>Here’s your money at a glance.</p></div><div className="month-select">January 2026 <span aria-hidden="true">⌄</span></div></section>
      <section className="summary-grid" aria-label="Monthly summary">
        <article className="summary-card balance-card"><div className="card-label">TOTAL BALANCE <span className="card-symbol">↗</span></div><div className="amount">K 0<span>.00</span></div><div className="card-note"><span className="soft-pill">ZMW</span> Across all accounts</div><div className="balance-decoration" aria-hidden="true">◒</div></article>
        <article className="summary-card"><div className="card-label">INCOME THIS MONTH</div><div className="amount">K 0<span>.00</span></div><div className="card-note"><span className="trend-icon">↗</span> No income recorded yet</div><div className="mini-bars" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div></article>
        <article className="summary-card"><div className="card-label">SPENT THIS MONTH</div><div className="amount">K 0<span>.00</span></div><div className="card-note"><span className="muted-dot" /> A fresh start this month</div><div className="mini-bars spent-bars" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /><i /></div></article>
      </section>

      <div className="section-grid">
        <section className="panel budgets-panel"><div className="panel-heading"><div><div className="eyebrow">KEEPING ON TRACK</div><h3>Budget overview</h3></div><button className="text-button" onClick={onOpenBudgets}>View budgets <span aria-hidden="true">→</span></button></div><div className="budget-empty"><div className="empty-illustration" aria-hidden="true"><span>◌</span><i>＋</i></div><h4>Your plan starts here</h4><p>Create a budget to give every kwacha a purpose.</p><button className="secondary-button" onClick={onOpenBudgets}>Set up a budget <span aria-hidden="true">→</span></button></div></section>
        <section className="panel activity-panel"><div className="panel-heading"><div><div className="eyebrow">THE LATEST</div><h3>Recent activity</h3></div><button className="icon-button" aria-label="More activity options">···</button></div><div className="activity-empty"><div className="activity-icon" aria-hidden="true">↕</div><p>No transactions yet</p><span>Your recent activity will show up here.</span></div></section>
      </div>

      <footer className="home-footer"><span><span className="privacy-dot" /> Private by design</span><span>Every kwacha counts.</span></footer>
    </>
  )
}

function EmptyPage({ page }: { page: Exclude<Page, 'Home'> }) {
  const details: Record<typeof page, { title: string; text: string; icon: string }> = {
    Transactions: { title: 'Your story starts with a transaction', text: 'Add income or an expense to see where your money goes.', icon: '↕' },
    Budgets: { title: 'Make a plan for your kwacha', text: 'Set spending limits that work for your life.', icon: '▤' },
    Settings: { title: 'Make it yours', text: 'Your preferences and privacy controls will live here.', icon: '⚙' },
  }
  const detail = details[page]
  return <section className="page-empty panel"><div className="page-empty-icon" aria-hidden="true">{detail.icon}</div><h2>{detail.title}</h2><p>{detail.text}</p></section>
}

export default App
