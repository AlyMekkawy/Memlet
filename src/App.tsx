const TABS = ["Home", "Journal", "Entities"];

export default function App() {
  return (
    <div className="app">
      <header className="at-cover">
        <h1 className="app-title">Memlet</h1>
      </header>
      <div className="app-book">
        <main className="at-page app-page" />
        <nav className="app-tabs" aria-label="Pages">
          {TABS.map((t) => (
            <button key={t} type="button" className="at-tab-main">
              {t}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
