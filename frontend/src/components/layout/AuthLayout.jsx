import { Link, Outlet } from 'react-router-dom';
import { APP_NAME } from '../../utils/constants';
import { ArrowRight } from 'lucide-react';

const AuthLayout = () => (
  <main className="auth-page">
    <div className="auth-shell">
      <section className="auth-hero">
        <header className="auth-brand">
          <Link to="/login" className="auth-brand-mark" aria-label={`${APP_NAME} home`}>
            RP
          </Link>
          <div>
            <h1>{APP_NAME}</h1>
            <p>Hospitality, thoughtfully managed</p>
          </div>
        </header>

        <div className="auth-hero-copy">
          <span className="auth-hero-eyebrow">WHAT WE DO</span>
          <h2>Stay Modern.</h2>
          <p>
            Thoughtful stays, seamless service and memorable dining,
            managed beautifully for every guest and every property.
          </p>
          <Link to="/demo/customer" className="auth-hero-link">
            Explore the experience
            <span><ArrowRight size={15} strokeWidth={2} /></span>
          </Link>
        </div>

        <div className="auth-hero-footer">
          <span>01</span>
          <span className="auth-hero-progress"><i /></span>
          <span>03</span>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-content">
          <Outlet />
        </div>
        <footer className="auth-footer">
          &copy; {new Date().getFullYear()} {APP_NAME}
        </footer>
      </section>
    </div>
  </main>
);

export default AuthLayout;
