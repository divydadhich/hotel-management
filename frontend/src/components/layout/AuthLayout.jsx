import { useEffect, useRef } from 'react';
import { Link, Outlet } from 'react-router-dom';
import { APP_NAME } from '../../utils/constants';
import { ArrowRight } from 'lucide-react';
import ThemeToggle from '../common/ThemeToggle';
import heroImage from '../../assets/hero.png';

const AuthLayout = () => {
  const heroRef = useRef(null);
  const sceneRef = useRef(null);
  const frameRef = useRef(0);

  useEffect(() => {
    const hero = heroRef.current;
    const scene = sceneRef.current;
    if (!hero || !scene) return undefined;

    const finePointer = window.matchMedia('(pointer: fine)').matches;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reduceMotion) return undefined;

    const onMove = (event) => {
      const rect = hero.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(() => {
        scene.style.transform = `translate3d(${x * -18}px, ${y * -12}px, 0) scale(1.08)`;
      });
    };

    const onLeave = () => {
      cancelAnimationFrame(frameRef.current);
      scene.style.transform = 'translate3d(0, 0, 0) scale(1.08)';
    };

    hero.addEventListener('pointermove', onMove);
    hero.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(frameRef.current);
      hero.removeEventListener('pointermove', onMove);
      hero.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <main className="auth-page">
      <div className="auth-theme-control">
        <ThemeToggle size="sm" />
      </div>
      <div className="auth-shell">
        <section
          ref={heroRef}
          className="auth-hero"
          style={{ '--auth-hero-image': `url(${heroImage})` }}
          aria-label="Hospitality welcome"
        >
          <div ref={sceneRef} className="auth-hero-scene" aria-hidden="true" />
          <header className="auth-brand">
            <Link to="/login" className="auth-brand-mark" aria-label={`${APP_NAME} home`}>
              HS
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
              Explore the guest menu
              <span><ArrowRight size={15} strokeWidth={2} aria-hidden /></span>
            </Link>
          </div>

          <div className="auth-hero-footer" aria-hidden="true">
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
};

export default AuthLayout;
