import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

/**
 * Accessible light/dark control for sign-in and staff chrome.
 */
const ThemeToggle = ({ className = '', size = 'md' }) => {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === 'dark';
  const dim = size === 'sm' ? 32 : 36;
  const icon = size === 'sm' ? 15 : 17;

  return (
    <button
      type="button"
      className={`theme-toggle ${className}`}
      onClick={toggleTheme}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      aria-pressed={isDark}
      title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      style={{ width: dim, height: dim }}
    >
      {isDark ? <Sun size={icon} strokeWidth={2} aria-hidden /> : <Moon size={icon} strokeWidth={2} aria-hidden />}
    </button>
  );
};

export default ThemeToggle;
