import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, SettingsProvider, ThemeProvider, ToastProvider, useAuth, useSettings } from './store.jsx';
import { api } from './api.js';
import { Avatar, Logo, Spinner, ThemeToggle, Toasts } from './ui.jsx';
import Home from './pages/Home.jsx';
import Contestants, { ContestantDetail } from './pages/Contestants.jsx';
import Polls, { PollDetail } from './pages/Polls.jsx';
import Leaderboard from './pages/Leaderboard.jsx';
import Tasks from './pages/Tasks.jsx';
import News from './pages/News.jsx';
import Videos from './pages/Videos.jsx';
import { Login, Register, ForgotPassword, ResetPassword } from './pages/Auth.jsx';
import Profile from './pages/Profile.jsx';
import Notifications from './pages/Notifications.jsx';
import Admin from './pages/Admin.jsx';

const NAV = [
  { to: '/', label: 'Home', end: true },
  { to: '/contestants', label: 'Contestants' },
  { to: '/polls', label: 'Vote' },
  { to: '/leaderboard', label: 'Leaderboard' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/news', label: 'News' },
  { to: '/videos', label: 'Videos 24x7' },
];

function TopNav() {
  const { user, logout, isAdmin } = useAuth();
  const { settings } = useSettings();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [unread, setUnread] = useState(0);
  const location = useLocation();
  const navigate = useNavigate();

  // Off-season: visitors (and signed-in members who are not admins) only get the
  // 24x7 video room, so the navigation is trimmed to just that link.
  const offSeason = settings.maintenanceMode && !isAdmin;

  useEffect(() => {
    setOpen(false);
    setMenu(false);
  }, [location.pathname]);

  const loadUnread = useCallback(async () => {
    if (!user) {
      setUnread(0);
      return;
    }
    try {
      const data = await api.get('/notifications');
      setUnread(data.unread || 0);
    } catch {
      setUnread(0);
    }
  }, [user]);

  useEffect(() => {
    loadUnread();
    const id = setInterval(loadUnread, 90000);
    return () => clearInterval(id);
  }, [loadUnread]);

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <header className="nav">
      <div className="container nav-inner">
        <Logo />
        <nav className={`nav-links ${open ? 'open' : ''}`} aria-label="Main navigation">
          {(offSeason ? NAV.filter((item) => item.to === '/videos') : NAV).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
            >
              {item.label}
            </NavLink>
          ))}
          {isAdmin ? (
            <NavLink to="/admin" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Admin
            </NavLink>
          ) : null}
          {user && !offSeason ? (
            <NavLink to="/profile" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              Profile
            </NavLink>
          ) : (
            <>
              <NavLink to="/login" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                Log in
              </NavLink>
              {!offSeason ? (
                <NavLink to="/register" className="nav-link">
                  Join
                </NavLink>
              ) : null}
            </>
          )}
        </nav>

        <div className="nav-actions">
          <ThemeToggle />
          {user ? (
            <>
              <Link to="/notifications" className="icon-btn" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
                <span aria-hidden="true">🔔</span>
                {unread > 0 ? <span className="dot">{unread > 9 ? '9+' : unread}</span> : null}
              </Link>
              <div style={{ position: 'relative' }}>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setMenu((v) => !v)}
                  aria-label="Account menu"
                  aria-expanded={menu}
                >
                  <Avatar name={user.displayName || user.username} src={user.avatarUrl} />
                </button>
                {menu ? (
                  <div className="card card-pad-sm" style={{ position: 'absolute', right: 0, top: 48, width: 220, zIndex: 90 }}>
                    <div className="dim" style={{ marginBottom: 6 }}>
                      Signed in as
                    </div>
                    <div style={{ fontWeight: 700, marginBottom: 10, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {user.displayName || user.username}
                    </div>
                    {!offSeason ? (
                      <>
                        <Link to="/profile" className="btn btn-ghost btn-sm btn-block" style={{ marginBottom: 8 }}>
                          My profile
                        </Link>
                        <Link to="/notifications" className="btn btn-ghost btn-sm btn-block" style={{ marginBottom: 8 }}>
                          Notifications
                        </Link>
                      </>
                    ) : null}
                    {isAdmin ? (
                      <Link to="/admin" className="btn btn-gold btn-sm btn-block" style={{ marginBottom: 8 }}>
                        Admin dashboard
                      </Link>
                    ) : null}
                    <button type="button" className="btn btn-danger btn-sm btn-block" onClick={handleLogout}>
                      Log out
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          ) : offSeason ? (
            <Link to="/login" className="btn btn-ghost btn-sm">
              Admin login
            </Link>
          ) : (
            <Link to="/register" className="btn btn-gold btn-sm">
              Join BB20
            </Link>
          )}
          <button
            type="button"
            className="icon-btn menu-toggle"
            onClick={() => setOpen((v) => !v)}
            aria-label="Toggle menu"
            aria-expanded={open}
          >
            {open ? '✕' : '☰'}
          </button>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { settings } = useSettings();
  const { isAdmin } = useAuth();
  const offSeason = settings.maintenanceMode && !isAdmin;
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <Logo />
            <p className="mt-1" style={{ maxWidth: '34ch' }}>
              {settings.siteTagline}
            </p>
            <p className="dim mt-2">
              BB20 is a fan-made community project. Everything here is built and voted on by fans.
            </p>
          </div>
          {offSeason ? (
            <>
              <div>
                <h4>Off-season</h4>
                <div className="footer-links">
                  <Link to="/videos">Videos / 24x7 room</Link>
                </div>
              </div>
              <div>
                <h4>Admin</h4>
                <div className="footer-links">
                  <Link to="/login">Admin login</Link>
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <h4>Community</h4>
                <div className="footer-links">
                  <Link to="/contestants">Contestants</Link>
                  <Link to="/polls">Vote in polls</Link>
                  <Link to="/leaderboard">Leaderboard</Link>
                  <Link to="/tasks">Tasks &amp; challenges</Link>
                </div>
              </div>
              <div>
                <h4>Updates</h4>
                <div className="footer-links">
                  <Link to="/news">News &amp; announcements</Link>
                  <Link to="/videos">Videos / 24x7</Link>
                  <Link to="/notifications">Notifications</Link>
                  <Link to="/profile">My activity</Link>
                </div>
              </div>
              <div>
                <h4>Account</h4>
                <div className="footer-links">
                  <Link to="/register">Create account</Link>
                  <Link to="/login">Log in</Link>
                  <Link to="/forgot-password">Reset password</Link>
                </div>
              </div>
            </>
          )}
        </div>
        <div className="row between mt-3" style={{ borderTop: '1px solid var(--border)', paddingTop: '1.2rem' }}>
          <span className="dim">© {new Date().getFullYear()} BB20 Fan Arena. All results shown are community votes.</span>
          <span className="dim">Made for fans, by fans.</span>
        </div>
      </div>
    </footer>
  );
}

function Protected({ children, adminOnly = false }) {
  const { user, loading, isAdmin } = useAuth();
  const location = useLocation();

  if (loading) return <Spinner label="Checking your session…" />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (adminOnly && !isAdmin) {
    return (
      <div className="page container">
        <div className="empty">
          <h3>Admin access only</h3>
          <p>Your account does not have an admin role. Ask the site owner to grant you one.</p>
          <Link to="/" className="btn btn-gold mt-2">
            Back to home
          </Link>
        </div>
      </div>
    );
  }
  return children;
}

// Off-season maintenance: visitors are auto-landed on the 24x7 video room. Only the
// room and the auth pages (so the owner can still reach /admin) stay reachable;
// every other route redirects to /videos. Admins keep full access.
const OPEN_IN_MAINTENANCE = ['/videos', '/login', '/register', '/forgot-password', '/reset-password'];

function MaintenanceGate({ children }) {
  const { settings, ready } = useSettings();
  const { isAdmin, loading } = useAuth();
  const location = useLocation();

  if (!ready) return <Spinner label="Loading BB20…" />;
  if (!settings.maintenanceMode) return children;
  if (loading) return <Spinner label="Checking your session…" />;
  if (isAdmin) return children;

  const path = location.pathname;
  const allowed = OPEN_IN_MAINTENANCE.some((p) => path === p || path.startsWith(`${p}/`));
  if (allowed) return children;
  return <Navigate to="/videos" replace />;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [pathname]);
  return null;
}

function Shell() {
  return (
    <div className="shell">
      <TopNav />
      <ScrollToTop />
      <MaintenanceGate>
        <main className="page">
          <div className="container">
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/contestants" element={<Contestants />} />
              <Route path="/contestants/:slug" element={<ContestantDetail />} />
              <Route path="/polls" element={<Polls />} />
              <Route path="/polls/:id" element={<PollDetail />} />
              <Route path="/leaderboard" element={<Leaderboard />} />
              <Route path="/tasks" element={<Tasks />} />
              <Route path="/news" element={<News />} />
              <Route path="/videos" element={<Videos />} />
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route
                path="/profile"
                element={
                  <Protected>
                    <Profile />
                  </Protected>
                }
              />
              <Route
                path="/notifications"
                element={
                  <Protected>
                    <Notifications />
                  </Protected>
                }
              />
              <Route
                path="/admin/*"
                element={
                  <Protected adminOnly>
                    <Admin />
                  </Protected>
                }
              />
              <Route
                path="*"
                element={
                  <div className="empty">
                    <h3>Page not found</h3>
                    <p>That page does not exist in the BB20 arena.</p>
                    <Link to="/" className="btn btn-gold mt-2">
                      Back to home
                    </Link>
                  </div>
                }
              />
            </Routes>
          </div>
        </main>
      </MaintenanceGate>
      <Footer />
      <Toasts />
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <SettingsProvider>
            <AuthProvider>
              <Shell />
            </AuthProvider>
          </SettingsProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
